# Real-Time WebTransport Messaging Server

A lightweight Rust-based real-time messaging server that uses WebTransport and FlatBuffers to provide fast, low-latency message transfer. The system is fully real time and does not store any messages. All communication is routed live through rooms identified by name.

The demo website runs on `http://localhost:5001` and demonstrates real-time message exchange between multiple browser tabs or devices.

## Features

### Real-time binary communication
Messages use FlatBuffers for efficient, low-overhead encoding and decoding.

### Room-based messaging
Clients join by room name and immediately receive all messages sent to that room.

### Rust performance
Built entirely in Rust for speed, stability, and concurrency.

### Browser support
Supported: Chrome, Firefox  
Pending: Safari (WebTransport is not stable on Safari)

### Stateless design
No persistence is used. All messages are transient and exist only during active sessions.

## Requirements

- Rust

## Running the Server

    git clone https://github.com/HGB467/web-transport-chat.git
    cd web-transport-chat
    cargo run

Open in your browser:

    http://localhost:5001

Open multiple tabs to observe real-time communication.

## How It Works

1. The client opens a WebTransport session.
2. Messages are serialized using FlatBuffers.
3. The server decodes the message and reads the room name.
4. The message is forwarded to all clients in that room.
5. Rooms automatically empty when clients disconnect.

## Future Enhancements

- Database integration for message history
- User presence and identity
- Authentication and permissions
- Room metadata and advanced features
- Full Safari support when stable
