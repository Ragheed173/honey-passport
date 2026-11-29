import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";

Deno.serve(createApp(readConfig((key) => Deno.env.get(key))));
