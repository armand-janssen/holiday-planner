import { createServer } from "node:http";
import { createFake } from "./fake.ts";

const port = Number(process.env.PORT ?? 3002);
const server = createServer(createFake());
server.listen(port, () => console.log(`fake external services listening on ${port}`));
process.on("SIGTERM", () => {
  // A request set to "no answer" keeps its connection open; close those too.
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
