// LinkBase Connect — ponto único de entrada do módulo. O roteador chama `registerConnect(on)` uma vez.
export { registerV1 as registerConnect } from "./v1";
export { hasScope, needsPaidApi, SCOPE_LIST, GRANTABLE_SCOPES, type GrantableScope } from "./scopes";
export { errorBody } from "./views";
