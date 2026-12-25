// Usernames and emails come from users, so escape them before using innerHTML
function escapeHtml(text) {
  const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text).replace(/[&<>"']/g, (char) => entities[char]);
}

// Error message from an API response
async function errorText(response) {
  const data = await response.json().catch(() => ({}));
  return data.error || data.message || "Something went wrong, try again";
}
