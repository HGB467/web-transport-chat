import * as flatbuffers from "https://cdn.jsdelivr.net/npm/flatbuffers@25.9.23/+esm";
import { Message } from "./chat/message.js";

let HASH;

let transport, writer, reader, currentStream, currentRoom;
let currentUsername = localStorage.getItem("chatUsername") || "";

const chatBox = document.getElementById("chat");
const form = document.getElementById("sendForm");
const input = document.getElementById("msgInput");
const roomTitle = document.getElementById("roomTitle");
const roomLabel = document.getElementById("roomLabel");
const emptyState = document.getElementById("emptyState");
const emptyCreateBtn = document.getElementById("emptyCreateBtn");
const modal = document.getElementById("createRoomModal");
const roomNameInput = document.getElementById("roomNameInput");
const confirmCreateBtn = document.getElementById("confirmCreateBtn");
const cancelCreateBtn = document.getElementById("cancelCreateBtn");
const alertToast = document.getElementById("alertToast");
const sendButton = document.querySelector(".send-btn");
const shareBtn = document.getElementById("shareBtn");
const usernameModal = document.getElementById("usernameModal");
const usernameInput = document.getElementById("usernameInput");
const usernameSaveBtn = document.getElementById("usernameSaveBtn");

let alertTimer;

function appendMessage(text, type, username) {
  const div = document.createElement("div");
  div.className = `message ${type}`;
  if (username) {
    const name = document.createElement("span");
    name.className = "message-username";
    name.textContent = username;
    div.appendChild(name);
  }
  const body = document.createElement("p");
  body.className = "message-text";
  body.textContent = text;
  div.appendChild(body);
  chatBox.appendChild(div);
  chatBox.scrollTop = chatBox.scrollHeight;
}

function showPage(id) {
  document.getElementById("roomsPage").classList.remove("active");
  document.getElementById("chatPage").classList.remove("active");
  document.getElementById(id + "Page").classList.add("active");
}

function setChatState(enabled) {
  if (enabled) {
    emptyState.classList.add("hidden");
    chatBox.classList.remove("hidden");
    form.classList.remove("hidden");
    input.disabled = false;
    if (sendButton) sendButton.disabled = false;
  } else {
    emptyState.classList.remove("hidden");
    chatBox.classList.add("hidden");
    form.classList.add("hidden");
    input.value = "";
    input.disabled = true;
    if (sendButton) sendButton.disabled = true;
  }
}

function showAlert(message) {
  if (!alertToast) return;
  alertToast.textContent = message;
  alertToast.classList.add("visible");
  clearTimeout(alertTimer);
  alertTimer = setTimeout(() => {
    alertToast.classList.remove("visible");
  }, 2400);
}

function openUsernameModal() {
  if (!usernameModal) return;
  usernameModal.classList.add("active");
  usernameModal.setAttribute("aria-hidden", "false");
  if (usernameInput) {
    usernameInput.value = currentUsername || "";
    setTimeout(() => usernameInput.focus(), 60);
  }
}

function closeUsernameModal() {
  if (!usernameModal) return;
  usernameModal.classList.remove("active");
  usernameModal.setAttribute("aria-hidden", "true");
}

function setUsername(value) {
  const trimmed = (value || "").trim();
  if (!trimmed) {
    showAlert("Enter a username");
    return false;
  }
  currentUsername = trimmed;
  localStorage.setItem("chatUsername", trimmed);
  closeUsernameModal();
  return true;
}

function ensureUsername() {
  if (!currentUsername) {
    openUsernameModal();
    return false;
  }
  return true;
}

function openModal() {
  if (!modal) return;
  modal.classList.add("active");
  modal.setAttribute("aria-hidden", "false");
  if (roomNameInput) {
    roomNameInput.value = "";
    setTimeout(() => roomNameInput.focus(), 60);
  }
}

function closeModal() {
  if (!modal) return;
  modal.classList.remove("active");
  modal.setAttribute("aria-hidden", "true");
}

async function initTransport(url) {
  const transport = new WebTransport(url, {
    serverCertificateHashes: [{ algorithm: "sha-256", value: HASH.buffer }],
  });
  await transport.ready;
  return transport;
}

function writeWithLengthPrefix(writer, bytes) {
  const header = new Uint8Array(4);
  new DataView(header.buffer).setUint32(0, bytes.length, false);
  const packet = new Uint8Array(4 + bytes.length);
  packet.set(header, 0);
  packet.set(bytes, 4);
  return writer.write(packet);
}

function renderRooms() {
  const list = document.getElementById("roomsList");
  list.innerHTML = "";
  const rooms = JSON.parse(localStorage.getItem("rooms") || "[]");

  if (rooms.length === 0) {
    const empty = document.createElement("div");
    empty.className = "rooms-empty";
    empty.textContent = "No rooms yet. Create one to begin chatting.";
    list.appendChild(empty);
    return;
  }

  rooms.forEach((roomId) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `room-card${roomId === currentRoom ? " active" : ""}`;
    button.innerHTML = `<span>#</span>${roomId}`;
    button.onclick = () => openRoom(roomId);
    list.appendChild(button);
  });
}

function createRoom(name) {
  const fallback = `room-${Math.random().toString(36).slice(2, 8)}`;
  const id = (name || "").trim() || fallback;
  const rooms = JSON.parse(localStorage.getItem("rooms") || "[]");
  if (!rooms.includes(id)) {
    rooms.push(id);
    localStorage.setItem("rooms", JSON.stringify(rooms));
    renderRooms();
    showAlert(`${id} is ready`);
    return id;
  }

  showAlert(`${id} already exists`);
  return null;
}

async function openRoom(roomId) {
  currentRoom = roomId;
  roomTitle.textContent = `#${roomId}`;
  if (roomLabel) roomLabel.classList.remove("hidden");
  if (shareBtn) shareBtn.classList.remove("hidden");
  showPage("chat");
  setChatState(true);
  renderRooms();
  await joinRoom(roomId);
}

async function leaveRoom() {
  if (currentStream) {
    try {
      writer.releaseLock();
      reader.releaseLock();

      await currentStream.readable.cancel();
      await currentStream.writable.abort();
      console.log(currentStream, "current stream closed");
    } catch (err) {
      console.log(err);
    }

    currentStream = null;
  }
  chatBox.innerHTML = "";
  currentRoom = null;
  roomTitle.textContent = "Select a Room";
  if (roomLabel) roomLabel.classList.add("hidden");
  if (shareBtn) shareBtn.classList.add("hidden");
  setChatState(false);
  renderRooms();
  showPage("rooms");
}

async function joinRoom(roomId) {
  if (!transport) return;

  const stream = await transport.createBidirectionalStream();
  writer = stream.writable.getWriter();
  currentStream = stream;

  const roomBytes = new TextEncoder().encode(roomId);
  await writeWithLengthPrefix(writer, roomBytes);

  reader = stream.readable.getReader();
  (async () => {
    let pending = new Uint8Array(0);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      const data = new Uint8Array(pending.length + value.length);
      data.set(pending);
      data.set(value, pending.length);
      pending = data;

      let offset = 0;
      while (pending.length - offset >= 4) {
        const dv = new DataView(pending.buffer, pending.byteOffset + offset);
        const msgLen = dv.getUint32(0, false);
        if (pending.length - offset < 4 + msgLen) break;

        const msgBytes = pending.slice(offset + 4, offset + 4 + msgLen);
        offset += 4 + msgLen;

        const fb = new flatbuffers.ByteBuffer(msgBytes);
        const msg = Message.getRootAsMessage(fb);
        const incomingUsername = msg.username() || "Unknown";
        const incomingText = msg.text() || "";
        const messageType =
          incomingUsername === currentUsername ? "sent" : "received";
        appendMessage(incomingText, messageType, incomingUsername);
      }
      pending = pending.slice(offset);
    }
  })();
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || !writer) return;
  if (!ensureUsername()) return;

  const builder = new flatbuffers.Builder(1024);
  const usernameOffset = builder.createString(currentUsername);
  const textOffset = builder.createString(text);
  Message.startMessage(builder);
  Message.addUsername(builder, usernameOffset);
  Message.addText(builder, textOffset);
  const msg = Message.endMessage(builder);
  builder.finish(msg);

  await writeWithLengthPrefix(writer, builder.asUint8Array());
  input.value = "";
});

async function connect() {
  const res = await fetch("/details");
  const info = await res.json();
  const port = info.webtransport_port;

  const arr =
    typeof info.cert_digest === "string"
      ? JSON.parse(info.cert_digest)
      : info.cert_digest;

  HASH = new Uint8Array(arr);

  transport = await initTransport(`https://localhost:${port}`);

  const params = new URLSearchParams(window.location.search);
  const queryRoom = params.get("roomId");

  const createRoomBtn = document.getElementById("createRoomBtn");
  if (createRoomBtn) createRoomBtn.onclick = openModal;
  if (emptyCreateBtn) emptyCreateBtn.onclick = openModal;
  if (confirmCreateBtn) {
    confirmCreateBtn.onclick = () => {
      if (createRoom(roomNameInput.value)) closeModal();
    };
  }
  if (cancelCreateBtn) {
    cancelCreateBtn.onclick = closeModal;
  }
  if (modal) {
    modal.addEventListener("click", (e) => {
      if (e.target.dataset.close === "modal") closeModal();
    });
  }
  if (roomNameInput) {
    roomNameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (createRoom(roomNameInput.value)) closeModal();
      }
    });
  }
  const handleUsernameSave = () => {
    if (usernameInput) setUsername(usernameInput.value);
  };
  if (usernameSaveBtn) {
    usernameSaveBtn.onclick = handleUsernameSave;
  }
  if (usernameInput) {
    usernameInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleUsernameSave();
      }
    });
  }
  if (usernameModal) {
    usernameModal.addEventListener("click", (e) => {
      if (e.target.dataset.close === "username-modal") closeUsernameModal();
    });
  }
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeModal();
      closeUsernameModal();
    }
  });
  document.getElementById("backBtn").onclick = leaveRoom;
  if (shareBtn) shareBtn.onclick = () => {
    if (currentRoom) {
      const link = `${window.location.origin}${window.location.pathname}?roomId=${currentRoom}`;
      navigator.clipboard
        .writeText(link)
        .then(() => showAlert("Room link copied"))
        .catch(() => showAlert("Unable to copy link"));
    }
  };

  renderRooms();
  ensureUsername();

  if (queryRoom) {
    const rooms = JSON.parse(localStorage.getItem("rooms") || "[]");
    if (!rooms.includes(queryRoom)) {
      rooms.push(queryRoom);
      localStorage.setItem("rooms", JSON.stringify(rooms));
    }
    openRoom(queryRoom);
  } else {
    showPage("rooms");
  }
}

setChatState(false);
connect();
