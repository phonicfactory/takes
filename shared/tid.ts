const ALPHABET = "234567abcdefghijklmnopqrstuvwxyz";
let last = 0;

/** An atproto TID: 53 bits of microseconds and 10 bits of clock id. Sorts by time as text. */
export function newTid(now = Date.now(), clockId = Math.floor(Math.random() * 1024)): string {
  last = Math.max(now * 1000, last + 1);
  return encode(last, 11) + encode(clockId, 2);
}

function encode(value: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out = ALPHABET.charAt(value % 32) + out;
    value = Math.floor(value / 32);
  }
  return out;
}
