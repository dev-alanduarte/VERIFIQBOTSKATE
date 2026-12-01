// Monta o PDF do documento com aparência de escaneado numa folha A4, bem leve:
// o lado é desenhado num canvas raster, exportado em JPEG de alta qualidade e
// embutido no PDF via DCTDecode (JPEG fica comprimido dentro do PDF) — isso derruba
// o tamanho de ~6–11 MB (PNG embutido) pra algumas centenas de KB, sem perda visível.
//
// - ladoScaneadoPdf(imgBuffer): UM lado (frente OU verso) por PDF. (usado pra separar)
// - documentoScaneadoPdf(buffers): frente e verso na mesma folha A4 (um PDF só).
import { createCanvas, loadImage } from 'canvas';

// A4 retrato: pixels (~200 DPI) pra desenhar, e pontos (1/72") pro tamanho da página.
const A4_PX = { w: 1654, h: 2339 };
const A4_PT = { w: 595.28, h: 841.89 };
const JPEG_QUALITY = 0.82;

function grainPattern(ctx, size = 256) {
  const tile = createCanvas(size, size);
  const tctx = tile.getContext('2d');
  const img = tctx.createImageData(size, size);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 120 + Math.floor(Math.random() * 135);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  tctx.putImageData(img, 0, 0);
  return ctx.createPattern(tile, 'repeat');
}

// Desenha um ou mais lados empilhados e centralizados numa folha A4 "escaneada".
function renderFolhaScan(ctx, imagens, { w, h }) {
  ctx.fillStyle = '#f4f2ec';
  ctx.fillRect(0, 0, w, h);

  const margemLateral = Math.round(w * 0.08);
  const cardW = w - margemLateral * 2;
  const gap = Math.round(h * 0.045);

  const layout = imagens.map((img) => {
    const escala = cardW / img.width;
    return { img, drawW: cardW, drawH: img.height * escala };
  });
  const alturaTotal = layout.reduce((s, c) => s + c.drawH, 0) + gap * (layout.length - 1);
  let y = Math.round((h - alturaTotal) / 2);

  for (const { img, drawW, drawH } of layout) {
    const cx = w / 2;
    const cy = y + drawH / 2;
    const angulo = ((Math.random() * 2 - 1) * 0.9 * Math.PI) / 180;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angulo);
    ctx.shadowColor = 'rgba(0,0,0,0.33)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 10;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    y += drawH + gap;
  }

  const vinheta = ctx.createRadialGradient(
    w / 2, h / 2, Math.min(w, h) * 0.35,
    w / 2, h / 2, Math.max(w, h) * 0.72,
  );
  vinheta.addColorStop(0, 'rgba(0,0,0,0)');
  vinheta.addColorStop(1, 'rgba(0,0,0,0.10)');
  ctx.fillStyle = vinheta;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.globalAlpha = 0.045;
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// Embute um JPEG numa página A4 (DCTDecode = JPEG fica comprimido dentro do PDF).
function jpegParaPdf(jpeg, pxW, pxH) {
  const { w: W, h: H } = A4_PT;
  const header = Buffer.from('%PDF-1.7\n%\xFF\xFF\xFF\xFF\n', 'latin1');
  const partes = [header];
  const offsets = [];
  let pos = header.length;
  const push = (buf) => { partes.push(buf); pos += buf.length; };
  const addObj = (num, body) => {
    offsets[num] = pos;
    push(Buffer.from(`${num} 0 obj\n${body}\nendobj\n`, 'latin1'));
  };

  addObj(1, '<</Type/Catalog/Pages 2 0 R>>');
  addObj(2, '<</Type/Pages/Kids[3 0 R]/Count 1>>');
  addObj(3, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]`
    + '/Resources<</XObject<</Im0 4 0 R>>>>/Contents 5 0 R>>');

  // obj 4: imagem (stream binário). y invertido no cm pra não sair de cabeça pra baixo.
  offsets[4] = pos;
  push(Buffer.from(`4 0 obj\n<</Type/XObject/Subtype/Image/Width ${pxW}/Height ${pxH}`
    + `/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpeg.length}>>\nstream\n`, 'latin1'));
  push(jpeg);
  push(Buffer.from('\nendstream\nendobj\n', 'latin1'));

  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  addObj(5, `<</Length ${content.length}>>\nstream\n${content}\nendstream`);

  const xrefPos = pos;
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i += 1) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xrefPos}\n%%EOF`;
  push(Buffer.from(xref, 'latin1'));

  return Buffer.concat(partes);
}

function folhaJpeg(imagens) {
  const canvas = createCanvas(A4_PX.w, A4_PX.h);
  const ctx = canvas.getContext('2d');
  renderFolhaScan(ctx, imagens, A4_PX);
  return canvas.toBuffer('image/jpeg', { quality: JPEG_QUALITY });
}

// Um lado (frente OU verso) numa folha A4 escaneada, como PDF leve.
export async function ladoScaneadoPdf(imgBuffer) {
  const img = await loadImage(imgBuffer);
  const jpeg = folhaJpeg([img]);
  return jpegParaPdf(jpeg, A4_PX.w, A4_PX.h);
}

// Frente e verso na mesma folha A4 (um PDF só), também leve.
export async function documentoScaneadoPdf(buffers) {
  const imagens = await Promise.all(buffers.filter(Boolean).map((b) => loadImage(b)));
  if (imagens.length === 0) throw new Error('Nenhuma imagem para montar o PDF.');
  const jpeg = folhaJpeg(imagens);
  return jpegParaPdf(jpeg, A4_PX.w, A4_PX.h);
}
