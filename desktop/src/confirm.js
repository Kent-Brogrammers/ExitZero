// WKWebView has no window.confirm, so ask the host. The request is synchronous
// because callers need the answer before continuing; any failure means "no".
// WebKit abandons slow synchronous requests, so "null" means "still open, ask again".
window.confirm = (message) => {
  try {
    const request = new XMLHttpRequest();
    do {
      request.open("POST", `${window.__EXITZERO_API_BASE_URL__}/desktop/confirm`, false);
      request.setRequestHeader("Content-Type", "application/json");
      request.send(JSON.stringify(String(message)));
    } while (request.status === 200 && request.responseText === "null");
    return request.status === 200 && request.responseText === "true";
  } catch {
    return false;
  }
};
