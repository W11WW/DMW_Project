#include "RoomManager.hpp"
#include <drogon/WebSocketController.h>
#include <json/json.h>

class ChatController : public drogon::WebSocketController<ChatController> {
private:
    RoomManager roomManager; // Your state store

public:
    WS_PATH_LIST_BEGIN
    WS_PATH_ADD("/chat");
    WS_PATH_LIST_END

    void handleNewConnection(const drogon::HttpRequestPtr& req, const drogon::WebSocketConnectionPtr& wsConn) override {
        // Use the memory address of the connection pointer as a completely unique User ID string
        std::string userId = std::to_string(reinterpret_cast<uintptr_t>(wsConn.get()));
        wsConn->setContext(std::make_shared<std::string>(userId)); 
    }

    void handleConnectionClosed(const drogon::WebSocketConnectionPtr& wsConn) override {
        auto userIdPtr = wsConn->getContext<std::string>();
        if (userIdPtr) {
            roomManager.removeUserFromAllRooms(*userIdPtr);
        }
    }

void handleNewMessage(const drogon::WebSocketConnectionPtr &wsConn, std::string &&message, const drogon::WebSocketMessageType &type) override
    {
        if (type != drogon::WebSocketMessageType::Text)
            return;

        auto userId = *(wsConn->getContext<std::string>());

        Json::Value root;
        Json::Reader reader;
        if (!reader.parse(message, root))
            return;

        std::string msgType = root["type"].asString();
        std::string targetRoom = root["room"].asString();
        auto room = roomManager.getOrCreateRoom(targetRoom);

        // --- HANDLER A: STANDARD TEXT MESSAGING ---
        if (msgType == "TEXT_MSG")
        {
            // Ensure the user's session and connection are registered in this room's map
            // so they are included in broadcasts even if they haven't joined voice yet!
            {
                std::lock_guard<std::mutex> lock(room->roomMtx);
                if (room->users.find(userId) == room->users.end())
                {
                    room->users[userId].wsConn = wsConn;
                    room->users[userId].username = root["username"].asString();
                }
            }

            // Bounce the incoming text JSON string to everyone else in the room
            room->broadcastText(message, userId);
        }

        else if (msgType == "ROOM_LEAVE")
        {
            roomManager.removeUserFromAllRooms(userId);
        }

        // --- HANDLER B: WEBRTC VOICE HANDSHAKE ---
else if (msgType == "VOICE_OFFER")
        {
            std::cout << "🟢 BACKEND RECEIVED VOICE_OFFER FOR ROOM: " << targetRoom << std::endl;
            std::string sdpOffer = root["sdp"].asString();
            
            // 1. Initialize configuration options
            rtc::Configuration config;
            config.iceServers.emplace_back("stun:stun.l.google.com:19302");

            rtc::IceCandidate iceCandidate("audio", 0, "167.233.139.196");
            config.iceCandidates.push_back(iceCandidate);

            // 🟢 CLEAN FIX: Delete the manual certificate type line entirely.
            // libdatachannel will handle generating the required DTLS certificates automatically under the hood!

            // 2. Pass the config directly into your PeerConnection
            auto pc = std::make_shared<rtc::PeerConnection>(config);

            // 2. Changed Direction to SendRecv so the backend accepts incoming mic packets from phones
            rtc::Description::Audio audioDesc("audio", rtc::Description::Direction::SendRecv);
            audioDesc.addOpusCodec(111); // 111 is the standard dynamic payload configuration type for Opus audio
            audioDesc.addSSRC(424242, "audio-send"); // Assign a unique SSRC identification number for the stream

            // Pass the concrete object description directly to track generation
            auto outboundTrack = pc->addTrack(audioDesc); 

            // 3. Cleaned up incoming track callbacks so it doesn't drop due to directional conflicts
            pc->onTrack([room, userId](std::shared_ptr<rtc::Track> remoteTrack)
            {
                std::cout << "🟢 BACKEND RECEIVED REMOTE AUDIO TRACK FROM USER: " << userId << std::endl;
                
                {
                    std::lock_guard<std::mutex> lock(room->roomMtx);
                    room->users[userId].inboundAudioTrack = remoteTrack; // Store inbound handle
                }

                remoteTrack->onMessage([room, userId](rtc::message_variant data) {
                    if (std::holds_alternative<rtc::binary>(data)) {
                        auto rtpBytes = std::get<rtc::binary>(data);
                        room->broadcastAudio(rtpBytes, userId); // Forward RTP packets to everyone else
                    }
                });
            });

            // Register the local description generation hook before setting remote offer
            pc->onLocalDescription([wsConn, targetRoom](rtc::Description description)
            {
                std::cout << "🟢 BACKEND GENERATED VOICE_ANSWER SUCCESSFULLY!" << std::endl;
                Json::Value response;
                response["type"] = "VOICE_ANSWER";
                response["room"] = targetRoom;
                response["sdp"] = std::string(description);
                wsConn->send(response.toStyledString()); 
            });

            try {
                pc->setRemoteDescription(rtc::Description(sdpOffer, "offer"));
            } catch (const std::exception& e) {
                std::cerr << "❌ WebRTC SDP Parsing Error: " << e.what() << std::endl;
            }

            // Secure everything into our room structure session map
            {
                std::lock_guard<std::mutex> lock(room->roomMtx);
                room->users[userId].wsConn = wsConn;
                room->users[userId].peerConn = pc;
                room->users[userId].outboundAudioTrack = outboundTrack; // Store outbound handle
                room->users[userId].username = root["username"].asString();
            }
        }
    }
};

//register_web_socket_controller(ChatController);