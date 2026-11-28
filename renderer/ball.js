"use strict";

const DRAG_THRESHOLD = 4;
const ball = document.querySelector(".ball");
const openButton = document.querySelector("#open-button");

let activePointerId = null;
let startScreenX = 0;
let startScreenY = 0;
let dragging = false;
let suppressClick = false;
let rafId = 0;

function clearSuppressClickLater() {
  setTimeout(() => {
    suppressClick = false;
  }, 0);
}

function finishPointer(event, cancelled) {
  if (event.pointerId !== activePointerId) return;
  activePointerId = null;
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  try {
    if (ball.hasPointerCapture(event.pointerId)) {
      ball.releasePointerCapture(event.pointerId);
    }
  } catch {
    // 忽略未捕获或已释放指针异常
  }
  ball.classList.remove("dragging");

  const wasDragging = dragging;
  dragging = false;
  if (wasDragging && !cancelled) window.ballApi.moveDrag();
  window.ballApi.endDrag();

  if (wasDragging) {
    suppressClick = true;
    clearSuppressClickLater();
    return;
  }
  if (!cancelled) {
    suppressClick = true;
    clearSuppressClickLater();
    window.ballApi.open();
  }
}

ball.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  activePointerId = event.pointerId;
  startScreenX = event.screenX;
  startScreenY = event.screenY;
  dragging = false;
  try {
    ball.setPointerCapture(event.pointerId);
  } catch {
    // 忽略不支持捕获的合成事件
  }
  window.ballApi.startDrag();
});

ball.addEventListener("pointermove", (event) => {
  if (event.pointerId !== activePointerId) return;
  if (!dragging) {
    if (Math.hypot(event.screenX - startScreenX, event.screenY - startScreenY) < DRAG_THRESHOLD) {
      return;
    }
    dragging = true;
    ball.classList.add("dragging");
  }
  if (!rafId) {
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      window.ballApi.moveDrag();
    });
  }
});

ball.addEventListener("pointerup", (event) => finishPointer(event, false));
ball.addEventListener("pointercancel", (event) => finishPointer(event, true));
ball.addEventListener("lostpointercapture", (event) => finishPointer(event, true));

openButton.addEventListener("click", () => {
  if (suppressClick) return;
  window.ballApi.open();
});

window.addEventListener("dragstart", (event) => {
  event.preventDefault();
});

window.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  window.ballApi.contextMenu();
});
