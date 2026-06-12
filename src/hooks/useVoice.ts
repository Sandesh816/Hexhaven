// Audio-only WebRTC voice chat for up to 4 players, full mesh, signaled
// through games/{gameId}/voiceSignals. No recording — streams are attached to
// <audio> elements and torn down on leave.
//
// Connection protocol:
//   - Joining a room publishes a 'join' signal addressed to everyone ('*').
//   - For each pair of connected peers, the LOWER uid is the offerer (this
//     gives a deterministic, glare-free mesh).
//   - 'offer' / 'answer' / 'candidate' signals carry JSON payloads and are
//     deleted by the recipient once consumed.

import {
  addDoc, collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, where,
} from 'firebase/firestore';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '../firebase';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
};

export type VoiceStatus = 'off' | 'connecting' | 'on' | 'denied' | 'error';

interface PeerEntry {
  pc: RTCPeerConnection;
  audio: HTMLAudioElement;
}

export function useVoice(gameId: string | null, uid: string | null) {
  const [status, setStatus] = useState<VoiceStatus>('off');
  const [muted, setMuted] = useState(false);
  const [connectedPeers, setConnectedPeers] = useState<string[]>([]);

  const localStream = useRef<MediaStream | null>(null);
  const peers = useRef<Map<string, PeerEntry>>(new Map());
  const unsubSignals = useRef<(() => void) | null>(null);

  const signalsCol = useCallback(
    () => collection(db, 'games', gameId!, 'voiceSignals'),
    [gameId],
  );

  const send = useCallback(async (to: string, type: string, payload: unknown) => {
    await addDoc(signalsCol(), {
      from: uid, to, type, payload: JSON.stringify(payload ?? {}), createdAt: serverTimestamp(),
    });
  }, [signalsCol, uid]);

  const refreshPeerList = useCallback(() => {
    setConnectedPeers([...peers.current.keys()]);
  }, []);

  const closePeer = useCallback((peerUid: string) => {
    const entry = peers.current.get(peerUid);
    if (!entry) return;
    entry.pc.onicecandidate = null;
    entry.pc.ontrack = null;
    entry.pc.close();
    entry.audio.srcObject = null;
    entry.audio.remove();
    peers.current.delete(peerUid);
    refreshPeerList();
  }, [refreshPeerList]);

  const makePeer = useCallback((peerUid: string): PeerEntry => {
    const existing = peers.current.get(peerUid);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);
    const audio = document.createElement('audio');
    audio.autoplay = true;
    document.body.appendChild(audio);

    localStream.current?.getTracks().forEach((t) => pc.addTrack(t, localStream.current!));
    pc.ontrack = (ev) => { audio.srcObject = ev.streams[0]; };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) void send(peerUid, 'candidate', ev.candidate.toJSON());
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) closePeer(peerUid);
      refreshPeerList();
    };

    const entry = { pc, audio };
    peers.current.set(peerUid, entry);
    refreshPeerList();
    return entry;
  }, [closePeer, refreshPeerList, send]);

  const handleSignal = useCallback(async (id: string, data: {
    from: string; to: string; type: string; payload: string;
  }) => {
    if (!uid || data.from === uid) return;
    if (data.to !== uid && data.to !== '*') return;
    const payload = JSON.parse(data.payload || '{}');

    if (data.type === 'join') {
      // Deterministic offerer: the lexicographically lower uid calls.
      if (uid < data.from) {
        const { pc } = makePeer(data.from);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await send(data.from, 'offer', offer);
      } else {
        // Announce ourselves directly so the lower uid offers to us too.
        await send(data.from, 'join', {});
      }
    } else if (data.type === 'offer') {
      const { pc } = makePeer(data.from);
      await pc.setRemoteDescription(new RTCSessionDescription(payload));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await send(data.from, 'answer', answer);
    } else if (data.type === 'answer') {
      const entry = peers.current.get(data.from);
      if (entry) await entry.pc.setRemoteDescription(new RTCSessionDescription(payload));
    } else if (data.type === 'candidate') {
      const entry = peers.current.get(data.from);
      if (entry) {
        try { await entry.pc.addIceCandidate(new RTCIceCandidate(payload)); } catch { /* late */ }
      }
    } else if (data.type === 'leave') {
      closePeer(data.from);
    }

    // Consume targeted signals (rules allow recipients to delete them).
    if (data.to === uid) {
      try { await deleteDoc(doc(db, 'games', gameId!, 'voiceSignals', id)); } catch { /* ok */ }
    }
  }, [closePeer, gameId, makePeer, send, uid]);

  const join = useCallback(async () => {
    if (!gameId || !uid || status === 'on' || status === 'connecting') return;
    setStatus('connecting');
    try {
      localStream.current = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch {
      setStatus('denied');
      return;
    }
    try {
      const q = query(signalsCol(), where('to', 'in', [uid, '*']));
      unsubSignals.current = onSnapshot(q, (snap) => {
        snap.docChanges().forEach((ch) => {
          if (ch.type === 'added') {
            void handleSignal(ch.doc.id, ch.doc.data() as Parameters<typeof handleSignal>[1]);
          }
        });
      });
      await send('*', 'join', {});
      setStatus('on');
    } catch {
      setStatus('error');
    }
  }, [gameId, handleSignal, send, signalsCol, status, uid]);

  const leave = useCallback(async () => {
    unsubSignals.current?.();
    unsubSignals.current = null;
    for (const peerUid of [...peers.current.keys()]) {
      try { await send(peerUid, 'leave', {}); } catch { /* ok */ }
      closePeer(peerUid);
    }
    localStream.current?.getTracks().forEach((t) => t.stop());
    localStream.current = null;
    setStatus('off');
    setMuted(false);
  }, [closePeer, send]);

  const toggleMute = useCallback(() => {
    setMuted((m) => {
      const next = !m;
      localStream.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
      return next;
    });
  }, []);

  // Tear everything down on unmount.
  useEffect(() => () => { void leave(); }, [leave]);

  return { status, muted, connectedPeers, join, leave, toggleMute };
}