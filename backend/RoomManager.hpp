#pragma once
#include <drogon/WebSocketController.h>
#include <rtc/rtc.hpp>
#include <unordered_map>
#include <string>
#include <mutex>
#include <memory>
#include <vector>
#include <algorithm>

// 1. Represents a single user session in a room
struct UserSession {
    drogon::WebSocketConnectionPtr wsConn;
    std::shared_ptr<rtc::PeerConnection> peerConn;
    std::shared_ptr<rtc::Track> inboundAudioTrack;  // 🟢 Renamed for clarity (from onTrack)
    std::shared_ptr<rtc::Track> outboundAudioTrack; // 🟢 ADD THIS: Track used to send data BACK to user
    std::string username;
};

// 2. Represents a Chat Room
class Room {
public:
    std::string name;
    // Key: Raw pointer address of WebSocket as a unique ID string
    std::unordered_map<std::string, UserSession> users;
    std::mutex roomMtx;

    void broadcastText(const std::string& message, const std::string& senderId) {
    std::lock_guard<std::mutex> lock(roomMtx);
    for (auto& [id, user] : users) {
        // Simple "!user.wsConn->disconnected()" check keeps it safe
        if (id != senderId && user.wsConn && !user.wsConn->disconnected()) {
            user.wsConn->send(message);
        }
    }
}

    void broadcastAudio(const rtc::binary& rtpPacket, const std::string& senderId) {
    std::lock_guard<std::mutex> lock(roomMtx);
    for (auto& [id, user] : users) {
        // 🟢 Push raw audio down the OUTBOUND track lanes of the other participants
        if (id != senderId && user.outboundAudioTrack && user.outboundAudioTrack->isOpen()) {
            try {
                user.outboundAudioTrack->send(rtpPacket);
            } catch (...) {
                // Keep the loop moving if someone silently disconnected
            }
        }
    }
}
};

// 3. Global Manager orchestrating all rooms
class RoomManager
{
private:
    std::unordered_map<std::string, std::shared_ptr<Room>> rooms;
    std::mutex managerMtx;

public:
    std::shared_ptr<Room> getOrCreateRoom(const std::string &roomName)
    {
        std::lock_guard<std::mutex> lock(managerMtx);
        if (rooms.find(roomName) == rooms.end())
        {
            auto newRoom = std::make_shared<Room>();
            newRoom->name = roomName;
            rooms[roomName] = newRoom;
        }
        return rooms[roomName];
    }

    void removeUserFromAllRooms(const std::string &userId)
    {
        std::lock_guard<std::mutex> lock(managerMtx);

        for (auto &[name, room] : rooms)
        {
            std::lock_guard<std::mutex> roomLock(room->roomMtx);

            // erase() returns 1 if the user was found and deleted, 0 otherwise
            if (room->users.erase(userId) > 0)
            {

                // Create a JSON notification payload
                Json::Value syncPayload;
                syncPayload["type"] = "ROOM_LEAVE_NOTIFY";
                syncPayload["room"] = name;
                syncPayload["userId"] = userId;

                std::string serializedMessage = syncPayload.toStyledString();

                // Manually broadcast this payload to everyone left in this specific room
                for (auto &[id, remainingUser] : room->users)
                {
                    if (remainingUser.wsConn && !remainingUser.wsConn->disconnected())
                    {

                        remainingUser.wsConn->send(serializedMessage);
                    }
                }
            }
        }
    }
};