/** GET /api/x/me: whether sign-in is set up, and who is signed in. */
import { handleMe } from "../../_lib/handlers.js";

export const onRequestGet = ({ request, env }) => handleMe(request, env);
