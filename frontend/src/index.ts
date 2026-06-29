import './styles.css';
import { init, classModule, propsModule, styleModule, eventListenersModule, h, VNode } from 'snabbdom';

const patch = init([classModule, propsModule, styleModule, eventListenersModule]);

// --- WebRTC & Global Network State ---
let ws: WebSocket | null = null;
let localStream: MediaStream | null = null;
let peerConnection: RTCPeerConnection | null = null;

let isProcessingAnswer = false;

// --- Application State ---
interface AppState {
  currentRoom: string;
  rooms: string[];
  messages: { user: string; text: string }[];
  voiceUsers: string[];
  isMuted: boolean;
  inVoice: boolean;
  user: { name: string; isEditing: boolean };
}

let state: AppState = {
  currentRoom: "General",
  rooms: ["General", "Gaming", "Code"],
  messages: [{ user: "System", text: "Welcome! Connecting to server..." }],
  voiceUsers: ["Alice", "Bob"],
  isMuted: false,
  inVoice: false,
  user: { 
    name: "Guest_" + Math.floor(Math.random() * 1000), 
    isEditing: false 
  }
};

// --- Connect to Drogon WebSocket backend ---
function connectWebSocket() {
  // Uses Vite's proxy connection over WS protocol
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${window.location.host}/chat`);

  ws.onopen = () => {
    state.messages.push({ user: "System", text: "Connected to Drogon C++ Core!" });

    if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: "TEXT_MSG", 
          room: state.currentRoom,
          username: state.user.name,
          text: "has joined the room."
        }));
    }
    render();
  };

  ws.onmessage = async (event) => {
    try {
      const data = JSON.parse(event.data);

      // Handler A: Incoming Chat Messages (Bounced from Drogon)
      if (data.type === "TEXT_MSG") {
        // Directly read the username field coming back from Drogon
        state.messages.push({
          user: data.username, 
          text: data.text
        });
        render();
      }

      else if (data.type === "ROOM_LEAVE_NOTIFY" && data.room === state.currentRoom) {
        // Filter out the disconnected client from the visible UI lists
        state.voiceUsers = state.voiceUsers.filter(u => !u.includes(data.userId));
        
        state.messages.push({ 
          user: "System", 
          text: `A user has left the room.` 
        });
        render();
      }
      
      if (data.type === "VOICE_ANSWER") {

        if (isProcessingAnswer || !peerConnection || peerConnection.signalingState !== "have-local-offer") {
          console.log(`Ignored duplicate VOICE_ANSWER payload synchronously.`);
          return;
        }
      
        isProcessingAnswer = true;
        
        if (peerConnection) {
          const cleanSdpLines = data.sdp
            .split('\n')
            .map((line: string) => line.trim())
            .filter((line: string) => line.length > 0);
      
          const unifiedSdp = cleanSdpLines.join('\r\n') + '\r\n';
      
          try {
            await peerConnection.setRemoteDescription({
              type: "answer",
              sdp: unifiedSdp
            });
            console.log("🔒 WebRTC State is now STABLE. Media pipes are fully open!");
          } catch (sdpError) {
            console.error("❌ Cleaned SDP execution failed:", sdpError);
          } finally {
            // Reset the lock when done processing (or if it fails)
            isProcessingAnswer = false;
          }
        }
      }
    } catch (err) {
      console.error("Error parsing incoming socket message: ", err);
    }
  };

  ws.onclose = () => {
    state.messages.push({ user: "System", text: "Disconnected. Retrying connection..." });
    render();
    setTimeout(connectWebSocket, 3000);
  };
}

// --- View Function ---
function view(state: AppState): VNode {
  return h('div', { props: { className: 'flex h-screen w-screen bg-gray-900 text-white font-sans' } }, [
    
    // LEFT SIDEBAR: Rooms
    h('div', { props: { className: 'w-64 bg-gray-800 p-4 flex flex-col gap-2' } }, [
      h('h2', { props: { className: 'text-xl font-bold mb-4' } }, 'Rooms'),
      ...state.rooms.map((room: string) => 
        h('button', { 
          props: { 
            className: `p-2 text-left rounded transition ${
              state.currentRoom === room ? 'bg-blue-600' : 'hover:bg-gray-700'
            }` 
          },
          on: { click: () => switchRoom(room) } 
        }, `# ${room}`)
      )
    ]),

    // CENTER: Chat Area
    h('div', { props: { className: 'flex-1 flex flex-col' } }, [
        // Profile header
        h('div', { props: { className: 'p-3 bg-gray-800 border-b border-gray-700 flex items-center gap-2' } }, [
            h('span', { props: { className: 'text-gray-400 text-sm' } }, 'Logged in as:'),
            state.user.isEditing
                ? h('input', {
                    props: { 
                      type: 'text', 
                      value: state.user.name, 
                      className: 'bg-gray-700 px-2 py-0.5 rounded text-white outline-none border border-blue-500 text-sm' 
                    },
                    on: {
                        blur: (e: any) => saveUsername(e.target.value),
                        keydown: (e: KeyboardEvent) => {
                            if (e.key === 'Enter') saveUsername((e.target as HTMLInputElement).value);
                        }
                    }
                })
                : h('span', { 
                    props: { className: 'font-semibold text-blue-400 cursor-pointer hover:underline text-sm' },
                    on: { click: () => { state.user.isEditing = true; render(); } } 
                  }, state.user.name),
            h('span', { props: { className: 'text-xs text-gray-500' } }, '(Click name to edit)')
        ]),

      // Messages Output
      h('div', { props: { className: 'flex-1 p-4 overflow-y-auto flex flex-col gap-2' } }, 
        state.messages.map((msg: any) => 
          h('div', [
            h('span', { props: { className: 'font-bold text-blue-400' } }, `${msg.user}: `),
            h('span', msg.text)
          ])
        )
      ),

      // Input Bar
      h('div', { props: { className: 'p-4 bg-gray-800 flex gap-4 items-center' } }, [
        h('input', {
          props: { 
            type: 'text', 
            placeholder: `Message #${state.currentRoom}...`, 
            className: 'flex-1 bg-gray-700 p-2 rounded outline-none text-white' 
          },
          on: { keydown: (e: KeyboardEvent) => { if (e.key === 'Enter') sendMessage(e); } }
        }),
        h('button', { 
          props: { 
            className: `px-4 py-2 rounded transition ${
              state.isMuted ? 'bg-red-600 hover:bg-red-500' : 'bg-gray-600 hover:bg-gray-500'
            }` 
          },
          on: { click: toggleMute } 
        }, state.isMuted ? 'Unmute Mic' : 'Mute Mic')
      ])
    ]),

    // RIGHT SIDEBAR: Voice Users
    h('div', { props: { className: 'w-64 bg-gray-800 p-4 flex flex-col' } }, [
      h('h2', { props: { className: 'text-xl font-bold mb-4' } }, 'Voice Chat'),
      h('button', { 
        props: { 
          className: `w-full py-2 mb-4 rounded font-bold transition ${
            state.inVoice ? 'bg-red-600 hover:bg-red-500' : 'bg-green-600 hover:bg-green-500'
          }` 
        },
        on: { click: toggleVoice } 
      }, state.inVoice ? 'Leave Voice' : 'Join Voice'),

      h('div', { props: { className: 'flex flex-col gap-2' } }, 
        state.voiceUsers.map((user: string) => 
          h('div', { props: { className: 'flex items-center gap-2' } }, [
            h('div', { props: { className: 'w-2 h-2 rounded-full bg-green-400' } }), 
            h('span', user)
          ])
        )
      )
    ])
  ]);
}

// --- Render Pipeline ---
let oldVNode: HTMLElement | VNode = document.getElementById('app')!;
function render() {
  const newVNode = view(state);
  oldVNode = patch(oldVNode, newVNode);
}

// --- State Mutations & WebRTC Logic ---

function switchRoom(room: string) { 
    if (room === state.currentRoom) return;
  
    // 1. Clean up active voice if they move rooms
    if (state.inVoice) {
      stopVoiceTrack();
      state.inVoice = false;
    }
  
    // 2. Notify backend we are switching (this forces the C++ side to migrate maps)
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: "ROOM_LEAVE", // A quick signal to let backend clean up our old room slot
        room: state.currentRoom,
        username: state.user.name
      }));
    }
  
    state.currentRoom = room; 
    state.messages = [{ user: "System", text: `Joined room #${room}` }]; // Clear local chat log for new room
    render(); 
  }

function toggleMute() { 
  state.isMuted = !state.isMuted;
  if (localStream) {
    localStream.getAudioTracks().forEach(track => track.enabled = !state.isMuted);
  }
  render(); 
}

async function toggleVoice() { 
    state.inVoice = !state.inVoice; 
    
    if (state.inVoice) {
      try {
        // 1. Request microphone input hardware access
        localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localStream.getAudioTracks().forEach(track => track.enabled = !state.isMuted);
  
        peerConnection = new RTCPeerConnection({
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
        });
  
        // 2. Add local tracks inside an explicit isolated MediaStream container 
        localStream.getTracks().forEach(track => {
          peerConnection!.addTrack(track, new MediaStream([track]));
        });
  
        // 3. Unpack and auto-play incoming audio tracks sent down from Drogon
        peerConnection.ontrack = (event) => {
          console.log("🎵 Incoming remote audio track detected!");
          
          let audioEl = document.getElementById("remote-audio-player") as HTMLAudioElement;
          if (!audioEl) {
            audioEl = document.createElement("audio");
            audioEl.id = "remote-audio-player";
            audioEl.autoplay = true;
            audioEl.controls = false; // Kept hidden, just plays sound
            document.body.appendChild(audioEl);
          }
          
          const incomingStream = event.streams && event.streams[0] 
            ? event.streams[0] 
            : new MediaStream([event.track]);
  
          audioEl.srcObject = incomingStream;
          
          // Programmatic play trigger to bypass aggressive browser autoplay blocks
          audioEl.play().catch(e => console.warn("Autoplay block bypassed or stream pending:", e));
        };
  
        // 4. Generate the SDP Handshake matching Drogon's requirements
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
  
        // Helper inline function to handle the safe transmission of the offer payload
        let offerSent = false;
        const sendVoiceOffer = () => {
          if (offerSent) return;
          if (ws && ws.readyState === WebSocket.OPEN && peerConnection) {
            console.log("🚀 Sending WebRTC Offer payload over WebSocket now!");
            ws.send(JSON.stringify({
              type: "VOICE_OFFER",
              room: state.currentRoom,
              username: state.user.name,
              sdp: peerConnection.localDescription!.sdp
            }));
            offerSent = true;
          }
        };
  
        // 5. ICE Network Gathering Trigger Controller
        if (peerConnection.iceGatheringState === 'complete') {
            if (ws && ws.readyState === WebSocket.OPEN && peerConnection) {
                console.log("Sending complete WebRTC Offer with baked-in ICE candidates!");
                ws.send(JSON.stringify({
                  type: "VOICE_OFFER",
                  room: state.currentRoom,
                  username: state.user.name,
                  sdp: peerConnection.localDescription!.sdp // This now includes your actual IP/ports!
                }));
              }
        } else {
          peerConnection.onicegatheringstatechange = () => {
            if (peerConnection!.iceGatheringState === 'complete') {
                if (ws && ws.readyState === WebSocket.OPEN && peerConnection) {
                    console.log("Sending complete WebRTC Offer with baked-in ICE candidates!");
                    ws.send(JSON.stringify({
                      type: "VOICE_OFFER",
                      room: state.currentRoom,
                      username: state.user.name,
                      sdp: peerConnection.localDescription!.sdp // This now includes your actual IP/ports!
                    }));
                  }
            }
          };
  
          // Fallback timeout: If local system network virtual adapters hang for > 500ms, force pass payload
          setTimeout(() => {
            if (ws && ws.readyState === WebSocket.OPEN && peerConnection) {
                console.log("Sending complete WebRTC Offer with baked-in ICE candidates!");
                ws.send(JSON.stringify({
                  type: "VOICE_OFFER",
                  room: state.currentRoom,
                  username: state.user.name,
                  sdp: peerConnection.localDescription!.sdp // This now includes your actual IP/ports!
                }));
              }
          }, 500);
        }
  
        state.voiceUsers.push(`${state.user.name} (You)`);
      } catch (err) {
        console.error("Failed to establish WebRTC media pipeline:", err);
        state.inVoice = false;
      }
    } else {
      stopVoiceTrack();
    }
    render(); 
  }

function stopVoiceTrack() {
  if (localStream) {
    localStream.getTracks().forEach(track => track.stop());
    localStream = null;
  }
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  state.voiceUsers = state.voiceUsers.filter(u => u !== `${state.user.name} (You)`);
  isProcessingAnswer = false;
}

function sendMessage(e: KeyboardEvent) {
    if (e.key !== 'Enter') return;
    
    const input = e.target as HTMLInputElement;
    const messageText = input.value.trim();
  
    if (messageText.length > 0 && ws && ws.readyState === WebSocket.OPEN) {
      // 1. Send to Drogon for everyone else
      ws.send(JSON.stringify({
        type: "TEXT_MSG",
        room: state.currentRoom,
        username: state.user.name,
        text: messageText
      }));
  
      // 2. 🟢 Add it locally to your own screen instantly
      state.messages.push({
        user: `${state.user.name} (You)`,
        text: messageText
      });
  
      input.value = ""; 
      render(); 
    }
  }

function saveUsername(newName: string) {
  const oldName = state.user.name;
  if (newName.trim().length > 0) {
    state.user.name = newName.trim();
    if (state.inVoice) {
      state.voiceUsers = state.voiceUsers.map(u => u === `${oldName} (You)` ? `${state.user.name} (You)` : u);
    }
  }
  state.user.isEditing = false;
  render();
}

// Init system runtime loop
connectWebSocket();
render();