/** GET /api/x/feed: the signed-in home timeline, newest first. */
import { handleFeed } from "../../_lib/handlers.js";

export const onRequestGet = ({ request, env }) => handleFeed(request, env);
