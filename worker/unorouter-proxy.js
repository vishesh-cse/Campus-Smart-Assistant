import { handleUnoRouterRequest } from "../shared/unorouter-handler.mjs";

export default {
    async fetch(request, env) {
        return handleUnoRouterRequest(request, env);
    }
};
