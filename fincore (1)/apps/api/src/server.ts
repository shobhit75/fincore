import "dotenv/config";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.NODE_ENV === "production" ? "0.0.0.0" : "0.0.0.0";

createApp().listen(port, host, () => {
  console.log(`FinCore API listening on ${host}:${port}`);
});
