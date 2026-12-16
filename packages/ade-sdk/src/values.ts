import { ChannelError, type Reader } from "./index.js";
const encoder = new TextEncoder();
export function serialize(value: unknown) {
  let nodes = 0,
    budget = 0;
  function inspect(input: unknown, depth: number) {
    if (++nodes > 16384 || depth > 24 || budget > 65536)
      throw new ChannelError("LIMIT");
    if (
      input === null ||
      typeof input === "boolean" ||
      (typeof input === "number" && Number.isFinite(input))
    )
      return;
    if (typeof input === "string") {
      budget += input.length;
      return;
    }
    if (!input || typeof input !== "object")
      throw new ChannelError("BAD_VALUE");
    const array = Array.isArray(input);
    if (
      array
        ? Object.getPrototypeOf(input) !== Array.prototype
        : ![null, Object.prototype].includes(Object.getPrototypeOf(input))
    )
      throw new ChannelError("BAD_VALUE");
    const keys = Object.keys(input);
    if (Reflect.ownKeys(input).length !== keys.length + (array ? 1 : 0))
      throw new ChannelError("BAD_VALUE");
    if (keys.length > 8192 || (array && keys.length !== input.length))
      throw new ChannelError("LIMIT");
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (
        array
          ? key !== String(i)
          : ["__proto__", "prototype", "constructor"].includes(key)
      )
        throw new ChannelError("BAD_VALUE");
      budget += key.length;
      const prop = Object.getOwnPropertyDescriptor(input, key);
      if (!prop || !("value" in prop)) throw new ChannelError("BAD_VALUE");
      inspect(prop.value, depth + 1);
    }
  }
  inspect(value, 0);
  if (budget > 65536) throw new ChannelError("LIMIT");
  const encoded = JSON.stringify(value);
  if (encoder.encode(encoded).length > 65536) throw new ChannelError("LIMIT");
  return encoded;
}
export function encoded(schema: Reader<unknown>, input: unknown) {
  try {
    return serialize(schema.parse(JSON.parse(serialize(input))));
  } catch (e) {
    if (e instanceof ChannelError) throw e;
    throw new ChannelError("BAD_VALUE");
  }
}
export const pair = (node: string, port: string) =>
  JSON.stringify([node, port]);
