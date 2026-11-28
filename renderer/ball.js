"use strict";

document.querySelector("#open-button").addEventListener("click", () => {
  window.ballApi.open();
});

window.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  window.ballApi.contextMenu();
});
