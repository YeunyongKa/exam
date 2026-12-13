/**
 * Request header in which the proxy passes on the full URL the browser asked
 * for (the client's own value is always overwritten). Safe Exam Browser
 * hashes that exact URL into its request headers.
 */
export const REQUEST_URL_HEADER = "x-exam-request-url";
