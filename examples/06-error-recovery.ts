import { chain, type ProxyHandler } from "@klnap/next-proxy-chain";

const failingHandler: ProxyHandler = () => {
  throw new Error("Synthetic handler failure for recovery demonstration");
};

export default chain([
  {
    name: "recoverable-example",
    handle: failingHandler,
    onError: () => new Response("Service unavailable", { status: 503 }),
  },
]);
