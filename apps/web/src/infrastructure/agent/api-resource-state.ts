export type ApiResourceState<T> = {
  path: string;
  ownerId: string | null;
  data: T | null;
  error: string;
};

/** Keep a previous result only while both the endpoint and account match. */
export function resourceForScope<T>(
  state: ApiResourceState<T>,
  path: string,
  ownerId: string,
): ApiResourceState<T> {
  return state.path === path && state.ownerId === ownerId
    ? state
    : { path, ownerId, data: null, error: "" };
}
