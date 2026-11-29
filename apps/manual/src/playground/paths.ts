// The playground's runner frame, as the page frames it (book plan BK25). The file is public/playground/frame.html,
// but the book's Worker serves HTML under Cloudflare's default html_handling, "auto-trailing-slash": a request for
// /playground/frame.html is redirected to /playground/frame, which serves the file. The page asks for the served path
// directly, and public/_headers gives that path the frame's own policy.

/** The URL path the runner frame is served at. */
export const FRAME_URL = "/playground/frame";
