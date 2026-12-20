/** GET /api/x/status: the same as /api/x/me. */
import { handleMe } from "../../_lib/handlers.js";

export const onRequestGet = ({ request, env }) => handleMe(request, env);
