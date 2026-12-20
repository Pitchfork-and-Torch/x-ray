/** POST /api/x/logout: sign out and clear the session cookie. */
import { handleLogout } from "../../_lib/handlers.js";

export const onRequest = ({ request, env }) => handleLogout(request, env);
