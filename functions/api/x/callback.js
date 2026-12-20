/** GET /api/x/callback: X sends the visitor back here after they approve. */
import { handleCallback } from "../../_lib/handlers.js";

export const onRequestGet = ({ request, env }) => handleCallback(request, env);
