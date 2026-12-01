// Monta o PDF do documento a partir dos buffers de imagem (frente/verso). Usa o
// backend PDF do próprio node-canvas (canvas já é dependência), sem biblioteca de
// PDF adicional.
//
// - documentoScaneadoPdf: coloca o documento numa folha A4 branca com margens,
//   sombra, leve inclinação e grão — parece escaneado numa impressora. (padrão)
// - imagensParaPdf: uma imagem por página, página do tamanho exato da imagem
//   (sangrado, sem folha ao redor).
import { createCanvas, loadImage } from 'canvas';

// A4 retrato em px @ ~200 DPI (210 × 297 mm).
const A4 = { w: 1654, h: 2339 };

export async function imagensParaPdf(buffers) {
  const imagens = await Promise.all(buffers.filter(Boolean).map((buffer) => loadImage(buffer)));
  if (imagens.length === 0) throw new Error('Nenhuma imagem para montar o PDF.');

  const [primeira] = imagens;
  const canvas = createCanvas(primeira.width, primeira.height, 'pdf');
  const ctx = canvas.getContext('2d');

  imagens.forEach((img, i) => {
    if (i > 0) ctx.addPage(img.width, img.height);
    ctx.drawImage(img, 0, 0, img.width, img.height);
  });

  return canvas.toBuffer('application/pdf');
}

// Textura de grão (ruído) pra dar cara de digitalização — um tile pequeno repetido,
// barato de gerar.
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

// Desenha frente+verso empilhados e centralizados numa folha A4 "escaneada".
function renderFolhaScan(ctx, imagens, { w, h }) {
  // Papel levemente fora do branco puro.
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
    // Inclinação sutil (±0,9°), como um documento largado torto no vidro do scanner.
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

  // Vinheta leve (escurecimento nas bordas, típico de digitalização).
  const vinheta = ctx.createRadialGradient(
    w / 2, h / 2, Math.min(w, h) * 0.35,
    w / 2, h / 2, Math.max(w, h) * 0.72,
  );
  vinheta.addColorStop(0, 'rgba(0,0,0,0)');
  vinheta.addColorStop(1, 'rgba(0,0,0,0.10)');
  ctx.fillStyle = vinheta;
  ctx.fillRect(0, 0, w, h);

  // Grão por cima de tudo.
  ctx.save();
  ctx.globalAlpha = 0.045;
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

export async function documentoScaneadoPdf(buffers, { umPorPagina = false } = {}) {
  const imagens = await Promise.all(buffers.filter(Boolean).map((buffer) => loadImage(buffer)));
  if (imagens.length === 0) throw new Error('Nenhuma imagem para montar o PDF.');

  const canvas = createCanvas(A4.w, A4.h, 'pdf');
  const ctx = canvas.getContext('2d');

  if (umPorPagina) {
    // Uma folha A4 por lado (frente numa página, verso na próxima).
    imagens.forEach((img, i) => {
      if (i > 0) ctx.addPage(A4.w, A4.h);
      renderFolhaScan(ctx, [img], A4);
    });
  } else {
    // Frente e verso na mesma folha A4.
    renderFolhaScan(ctx, imagens, A4);
  }

  return canvas.toBuffer('application/pdf');
}
