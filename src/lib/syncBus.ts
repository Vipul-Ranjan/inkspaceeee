// Tiny pub/sub so local saves can wake the cloud sync engine without import cycles.
type Fn = () => void;
const subs = new Set<Fn>();
export const onLocalChange = (fn: Fn) => {
  subs.add(fn);
  return () => subs.delete(fn);
};
export const notifyLocalChange = () => subs.forEach((f) => f());
