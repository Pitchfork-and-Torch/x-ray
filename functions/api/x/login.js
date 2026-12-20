/** GET /api/x/login: start Sign in with X. */
import { handleLogin } from "../../_lib/handlers.js";

export const onRequestGet = ({ request, env }) => handleLogin(request, env);
