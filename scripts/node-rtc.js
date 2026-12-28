import { RTCPeerConnection } from "node-datachannel/polyfill";

// libdatachannel generates SDP automatically and fires negotiationneeded
// synchronously inside createDataChannel. Browser callers install handlers
// just after creation and await setLocalDescription() before reading SDP.
class NodePeer extends RTCPeerConnection {
  pending = false;
  createDataChannel(label, options) {
    const channel = super.createDataChannel(label, options);
    this.pending = true;
    queueMicrotask(() => {
      if (this.pending) this.onnegotiationneeded?.(new Event("negotiationneeded"));
    });
    return channel;
  }
  get signalingState() {
    return this.pending ? "stable" : super.signalingState;
  }
  async setLocalDescription(description) {
    if (description) return super.setLocalDescription(description);
    const offer = this.pending;
    this.pending = false;
    await (offer ? this.createOffer() : this.createAnswer());
  }
}
globalThis.RTCPeerConnection = NodePeer;
