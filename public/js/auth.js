"use strict";

const form = $("auth");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = form.querySelector("[type=submit]");
  $("error").textContent = "";
  submit.disabled = true;
  try {
    await api("POST", form.dataset.endpoint, Object.fromEntries(new FormData(form)));
    location.href = form.dataset.next;
  } catch (error) {
    $("error").textContent = error.message;
    submit.disabled = false;
  }
});

$("show-password").addEventListener("change", (event) => {
  form.elements.password.type = event.target.checked ? "text" : "password";
});

$("guest")?.addEventListener("click", playAsGuest);
