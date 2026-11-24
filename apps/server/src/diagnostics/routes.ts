import { TodoApi } from "@todo/contract";
import { HttpApi } from "effect/http-api";

/** What a request is labelled when no endpoint of the contract matches it. */
export const unmatchedRoute = "unmatched";

/** One endpoint of the contract: `GET /profiles/:profile/tasks`. */
export interface RouteTemplate {
  readonly method: string;
  readonly path: string;
  readonly label: string;
  readonly segments: readonly string[];
  /** How many segments are fixed text, not a `:parameter`. */
  readonly fixed: number;
}

const segmentsOf = (path: string) =>
  path.split("/").filter((segment) => segment.length > 0);

/** The templates of the given endpoints, ready to be matched. */
export function compileRoutes(
  endpoints: readonly { readonly method: string; readonly path: string }[],
): readonly RouteTemplate[] {
  return endpoints.map(({ method, path }) => {
    const segments = segmentsOf(path);
    return {
      method: method.toUpperCase(),
      path,
      label: `${method.toUpperCase()} ${path}`,
      segments,
      fixed: segments.filter((segment) => !segment.startsWith(":")).length,
    };
  });
}

/**
 * Every endpoint of the contract, read from `TodoApi` itself, so an endpoint
 * added to the contract is labelled with no second table to keep.
 */
export function contractEndpoints(api: typeof TodoApi = TodoApi) {
  const endpoints: { method: string; path: string }[] = [];
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      endpoints.push({ method: endpoint.method, path: endpoint.path });
    },
  });
  return endpoints;
}

let contractRoutes: readonly RouteTemplate[] | undefined;
/** The templates of the contract, built once. */
export function routesOfContract() {
  contractRoutes ??= compileRoutes(contractEndpoints());
  return contractRoutes;
}

/**
 * The label a request is counted under: the template of the endpoint it
 * matches, such as `GET /profiles/:profile/tasks/:task`, never the concrete
 * path, so a Profile or a Task id never reaches Diagnostics. A fixed segment
 * wins over a parameter in the same place, a query or a trailing slash is
 * ignored, and a request that matches nothing is `unmatched`.
 */
export function routeLabel(
  method: string,
  path: string,
  routes: readonly RouteTemplate[] = routesOfContract(),
): string {
  const verb = method.toUpperCase();
  const requested = segmentsOf(path.split(/[?#]/, 1)[0] ?? "");
  let best: RouteTemplate | undefined;
  for (const route of routes) {
    if (route.method !== verb) continue;
    if (route.segments.length !== requested.length) continue;
    const matches = route.segments.every((segment, index) =>
      segment.startsWith(":") ? true : segment === requested[index],
    );
    if (matches && (best === undefined || route.fixed > best.fixed))
      best = route;
  }
  return best?.label ?? unmatchedRoute;
}
