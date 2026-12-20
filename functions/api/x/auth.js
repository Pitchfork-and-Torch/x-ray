/** GET /api/x/auth: the same as /api/x/login. */
import { handleLogin } from "../../_lib/handlers.js";

export const onRequestGet = ({ request, env }) => handleLogin(request, env);
