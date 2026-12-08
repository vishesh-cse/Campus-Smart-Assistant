import { handleUnoRouterRequest } from "../shared/unorouter-handler.mjs";

export const config = {
    runtime: "edge"
};

export default function handler(request) {
    return handleUnoRouterRequest(request, process.env);
}
