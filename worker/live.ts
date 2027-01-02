import { DurableObject } from "cloudflare:workers";

/**
 * One per person (`LIVE` in wrangler.jsonc), holding open a socket for each of their screens that's
 * waiting to hear. It only ever says "changed", so nothing private passes through it. The sockets
 * hibernate, so waiting costs nothing.
 */
export class LiveRoom extends DurableObject {
  override fetch(request: Request): Response {
    if (request.headers.get("upgrade") === "websocket") {
      const { 0: theirs, 1: ours } = new WebSocketPair();
      this.ctx.acceptWebSocket(ours);
      return new Response(null, { status: 101, webSocket: theirs });
    }
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send("changed");
      } catch {
        // They've just gone.
      }
    }
    return new Response(null, { status: 204 });
  }

  /** Screens have nothing to say. */
  override webSocketMessage(): void {}
}

/** Who's watching, by account. */
export interface Live {
  watch(did: string, request: Request): Promise<Response>;
  changed(did: string): Promise<void>;
}

export const liveRooms = (rooms: DurableObjectNamespace): Live => ({
  watch: (did, request) => rooms.get(rooms.idFromName(did)).fetch(request),
  changed: async (did) => void (await rooms.get(rooms.idFromName(did)).fetch("https://live.room/changed", { method: "POST" })),
});
