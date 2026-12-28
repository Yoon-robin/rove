// The account's picture (96×96 RGB in base64, as RobinCloud keeps it), or the first letter of its name:
// in the toolbar (ui.js) and in the account's box (overlay.js).
const faces = new Map(); // its name (state.account.face) → the picture asked for once
function drawFace(node, a) {
  const key = `${a.face}:${a.user}:${a.display}`;
  if (node.dataset.face === key) return;
  node.dataset.face = key;
  node.textContent = [...(a.display || a.user)][0]?.toUpperCase() || "";
  if (!a.face) return;
  if (!faces.has(a.face)) { faces.clear(); faces.set(a.face, rove.ask("rove:face")); }
  faces.get(a.face).then((photo) => {
    if (node.dataset.face !== key || photo?.length !== 36864) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 96;
    const g = canvas.getContext("2d"), image = g.createImageData(96, 96), rgb = atob(photo);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      image.data[j] = rgb.charCodeAt(i);
      image.data[j + 1] = rgb.charCodeAt(i + 1);
      image.data[j + 2] = rgb.charCodeAt(i + 2);
      image.data[j + 3] = 255;
    }
    g.putImageData(image, 0, 0);
    node.replaceChildren(canvas);
  });
}
