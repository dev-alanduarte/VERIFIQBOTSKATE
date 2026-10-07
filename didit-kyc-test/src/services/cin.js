// Carteira de Identidade Nacional (CIN) desenhada inteira no canvas — não há
// molde de imagem. Campos e fontes seguem o MI-CIN (Resolução CEFIC nº 24/2025:
// Tahoma Bold, texto preto); o MRZ segue ICAO 9303 formato TD1 (3 linhas × 30),
// que é o que a Didit usa pra extrair nome, nascimento, validade e número.
import { createCanvas, loadImage, registerFont } from 'canvas';
import QRCode from 'qrcode';
import path from 'node:path';

const PUBLIC_DIR = path.join(process.cwd(), 'public');
registerFont(path.join(PUBLIC_DIR, 'fonts/fontesrg/tahoma-regular.ttf'), { family: 'Tahoma CIN', weight: '400' });
registerFont(path.join(PUBLIC_DIR, 'fonts/fontesrg/tahoma-bold.ttf'), { family: 'Tahoma CIN', weight: '700' });
// Sem OCR-B disponível, Arial Narrow é a mais próxima em proporção (alta e
// estreita, sem serifa). Courier New Bold foi testada: a Didit confundia D/O,
// 1/I, 6/G, M/0, J/O, U/O, E/S e invalidava os dígitos verificadores.
registerFont(path.join(PUBLIC_DIR, 'fonts/fontescnh/ArialNarrow-Regular.ttf'), { family: 'CIN MRZ', weight: '400' });

// ID-1 (85,6 × 53,98 mm) a ~16,4 px/mm — mesma largura da CNH, que a Didit classifica bem.
export const CIN_W = 1400;
export const CIN_H = 883;
const RADIUS = 52;
const GREEN = '#0b5d2a';
const LABEL = '#3d5c45';
const INK = '#111111';

// ===================== MRZ (ICAO 9303, TD1) =====================
const WEIGHTS = [7, 3, 1];

function mrzCharValue(ch) {
  if (ch === '<') return 0;
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  return code - 55;
}

export function mrzCheckDigit(field) {
  let sum = 0;
  for (let i = 0; i < field.length; i++) sum += mrzCharValue(field[i]) * WEIGHTS[i % 3];
  return String(sum % 10);
}

export function mrzText(value) {
  return String(value || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '<')
    .replace(/^<+|<+$/g, '');
}

const fill = (s, n) => (s + '<'.repeat(n)).slice(0, n);

function toYYMMDD(ddmmyyyy) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(ddmmyyyy || '');
  return m ? m[3].slice(2) + m[2] + m[1] : '<<<<<<';
}

// Número com mais de 9 caracteres (caso do CPF) segue a regra ICAO: 9 primeiros
// nas posições 6-14, filler na 15, o resto + dígito verificador do número inteiro
// no início do campo opcional.
export function buildTd1Mrz({
  docCode = 'ID', issuer = 'BRA', nationality = 'BRA',
  docNumber, birth, expiry, sex, surname, givenNames,
}) {
  const number = mrzText(docNumber);
  const numberBlock = number.length <= 9
    ? fill(number, 9) + mrzCheckDigit(fill(number, 9)) + fill('', 15)
    : number.slice(0, 9) + '<' + fill(number.slice(9) + mrzCheckDigit(number), 15);
  const line1 = fill(docCode, 2) + fill(issuer, 3) + numberBlock;

  const b = toYYMMDD(birth);
  const e = toYYMMDD(expiry);
  const sexChar = sex === 'F' || sex === 'M' ? sex : '<';
  const line2Base = b + mrzCheckDigit(b) + sexChar + e + mrzCheckDigit(e) + fill(nationality, 3) + fill('', 11);
  const composite = mrzCheckDigit(
    line1.slice(5) + line2Base.slice(0, 7) + line2Base.slice(8, 15) + line2Base.slice(18, 29),
  );
  const line2 = line2Base + composite;

  const line3 = fill(`${mrzText(surname)}<<${mrzText(givenNames)}`, 30);
  return [line1, line2, line3];
}

const PARTICULAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'DI', 'DEL', 'VON', 'VAN']);

// Sobrenome = última palavra (arrastando partículas tipo "DE"); prenome = o resto.
export function splitNome(nome) {
  const words = String(nome || '').trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { prenome: words[0] || '', sobrenome: '' };
  let i = words.length - 1;
  while (i > 1 && PARTICULAS.has(words[i - 1])) i--;
  return { prenome: words.slice(0, i).join(' '), sobrenome: words.slice(i).join(' ') };
}

// ===================== Desenho =====================
function roundedRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawCardBase(ctx) {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, CIN_W, CIN_H);

  ctx.save();
  roundedRectPath(ctx, 0.5, 0.5, CIN_W - 1, CIN_H - 1, RADIUS);
  ctx.clip();

  const g = ctx.createLinearGradient(0, 0, CIN_W, CIN_H);
  g.addColorStop(0, '#e9f4ea');
  g.addColorStop(0.5, '#ffffff');
  g.addColorStop(1, '#e6eff9');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CIN_W, CIN_H);

  ctx.globalAlpha = 0.10;
  [['#1b8a3f', -200], ['#f6c90e', 80], ['#1d4ed8', 360]].forEach(([color, off]) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(CIN_W + off, 0);
    ctx.lineTo(CIN_W + off + 180, 0);
    ctx.lineTo(CIN_W + off - 520, CIN_H);
    ctx.lineTo(CIN_W + off - 700, CIN_H);
    ctx.closePath();
    ctx.fill();
  });

  ctx.globalAlpha = 0.12;
  ctx.lineWidth = 1;
  for (let i = 0; i < 28; i++) {
    ctx.strokeStyle = i % 2 ? '#1b8a3f' : '#1d4ed8';
    ctx.beginPath();
    for (let x = 0; x <= CIN_W; x += 8) {
      const y = CIN_H / 2 + Math.sin(x / 95 + i * 0.45) * (120 + i * 9) + (i - 14) * 6;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  roundedRectPath(ctx, 1, 1, CIN_W - 2, CIN_H - 2, RADIUS);
  ctx.strokeStyle = '#b9c9bb';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawFlag(ctx, x, y) {
  const w = 120;
  const h = 84;
  ctx.save();
  roundedRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = '#009c3b';
  ctx.fill();
  ctx.fillStyle = '#ffdf00';
  ctx.beginPath();
  ctx.moveTo(x + w / 2, y + 10);
  ctx.lineTo(x + w - 12, y + h / 2);
  ctx.lineTo(x + w / 2, y + h - 10);
  ctx.lineTo(x + 12, y + h / 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#002776';
  ctx.beginPath();
  ctx.arc(x + w / 2, y + h / 2, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPhotoCover(ctx, photo, box) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.fillStyle = '#e8ece8';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  if (photo) {
    const boxRatio = box.w / box.h;
    const imgRatio = photo.width / photo.height;
    const drawH = imgRatio > boxRatio ? box.h : box.w / imgRatio;
    const drawW = imgRatio > boxRatio ? box.h * imgRatio : box.w;
    ctx.drawImage(photo, box.x + (box.w - drawW) / 2, box.y + (box.h - drawH) / 2, drawW, drawH);
  }
  ctx.restore();
  ctx.strokeStyle = '#9aa89c';
  ctx.lineWidth = 2;
  ctx.strokeRect(box.x, box.y, box.w, box.h);
}

function label(ctx, text, x, y) {
  ctx.font = '700 22px "Tahoma CIN"';
  ctx.fillStyle = LABEL;
  ctx.fillText(text, x, y);
}

function value(ctx, text, x, y, size = 34) {
  ctx.font = `700 ${size}px "Tahoma CIN"`;
  ctx.fillStyle = INK;
  ctx.fillText(text, x, y);
}

function wrapWords(ctx, text, maxWidth, font) {
  ctx.font = font;
  const lines = [];
  let line = '';
  String(text).split(/\s+/).filter(Boolean).forEach((word) => {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

function drawMrz(ctx, lines, x0, y0, advance, lineHeight) {
  ctx.save();
  roundedRectPath(ctx, 0.5, 0.5, CIN_W - 1, CIN_H - 1, RADIUS);
  ctx.clip();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, y0 - lineHeight + 8, CIN_W, CIN_H - (y0 - lineHeight + 8));
  ctx.restore();

  ctx.font = '400 58px "CIN MRZ"';
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  lines.forEach((line, i) => {
    const y = y0 + i * lineHeight;
    for (let j = 0; j < line.length; j++) {
      ctx.fillText(line[j], x0 + j * advance + advance / 2, y);
    }
  });
  ctx.textAlign = 'left';
}

function drawFront(ctx, f, photo) {
  drawCardBase(ctx);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.fillStyle = GREEN;
  ctx.font = '700 26px "Tahoma CIN"';
  ctx.fillText('REPÚBLICA FEDERATIVA DO BRASIL', 70, 70);
  ctx.font = '700 46px "Tahoma CIN"';
  ctx.fillText('CARTEIRA DE IDENTIDADE NACIONAL', 70, 122);
  drawFlag(ctx, 1210, 42);

  drawPhotoCover(ctx, photo, { x: 70, y: 175, w: 400, h: 520 });

  let signatureSize = 46;
  ctx.font = `400 ${signatureSize}px "Bimbo"`;
  while (signatureSize > 24 && ctx.measureText(f.assinatura).width > 380) {
    signatureSize -= 2;
    ctx.font = `400 ${signatureSize}px "Bimbo"`;
  }
  ctx.fillStyle = 'rgba(20, 20, 20, 0.92)';
  ctx.fillText(f.assinatura, 80, 778);
  ctx.strokeStyle = '#7a8a7a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(70, 790);
  ctx.lineTo(470, 790);
  ctx.stroke();
  label(ctx, 'ASSINATURA DO TITULAR', 70, 818);

  const X = 520;
  label(ctx, 'NOME / NAME', X, 190);
  wrapWords(ctx, f.nome, 820, '700 36px "Tahoma CIN"').slice(0, 2)
    .forEach((line, i) => value(ctx, line, X, 232 + i * 42, 36));

  let y = 345;
  label(ctx, 'DATA DE NASCIMENTO / DATE OF BIRTH', X, y);
  value(ctx, f.dataNascimento, X, y + 40);
  label(ctx, 'SEXO / SEX', 1020, y);
  value(ctx, f.sexo, 1020, y + 40);
  label(ctx, 'NACIONALIDADE', 1150, y);
  value(ctx, f.nacionalidade, 1150, y + 40, 28);

  y += 100;
  label(ctx, 'NATURALIDADE / PLACE OF BIRTH', X, y);
  value(ctx, f.naturalidade, X, y + 40, 30);

  y += 100;
  label(ctx, 'FILIAÇÃO / FILIATION', X, y);
  f.filiacao.slice(0, 2).forEach((line, i) => value(ctx, line, X, y + 38 + i * 34, 28));

  y = 735;
  label(ctx, 'REGISTRO GERAL (CPF) / ID NUMBER', X, y);
  value(ctx, f.cpf, X, y + 48, 44);
  label(ctx, 'VALIDADE / EXPIRY', 1040, y);
  value(ctx, f.validade, 1040, y + 48, 40);
}

function drawBack(ctx, f, qrImage) {
  drawCardBase(ctx);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  ctx.fillStyle = GREEN;
  ctx.font = '700 30px "Tahoma CIN"';
  ctx.fillText('CARTEIRA DE IDENTIDADE NACIONAL', 70, 72);
  ctx.font = '400 22px "Tahoma CIN"';
  ctx.fillStyle = LABEL;
  ctx.fillText('VÁLIDA EM TODO O TERRITÓRIO NACIONAL', 70, 104);

  let y = 175;
  label(ctx, 'DATA DE EXPEDIÇÃO / DATE OF ISSUE', 70, y);
  value(ctx, f.dataExpedicao, 70, y + 40);
  label(ctx, 'ÓRGÃO EXPEDIDOR / ISSUING AUTHORITY', 520, y);
  value(ctx, f.orgaoEmissor, 520, y + 40);

  y += 105;
  label(ctx, 'LOCAL DE EMISSÃO / PLACE OF ISSUE', 70, y);
  value(ctx, f.localEmissao, 70, y + 40, 30);
  label(ctx, 'REGISTRO GERAL (CPF)', 520, y);
  value(ctx, f.cpf, 520, y + 40, 30);

  y += 105;
  label(ctx, 'NOME / NAME', 70, y);
  wrapWords(ctx, f.nome, 900, '700 28px "Tahoma CIN"').slice(0, 2)
    .forEach((line, i) => value(ctx, line, 70, y + 38 + i * 32, 28));

  ctx.drawImage(qrImage, 1040, 150, 290, 290);

  drawMrz(ctx, f.mrz, 55, 672, 43, 76);
}

export async function renderCin(formData, photo) {
  const qrBuffer = await QRCode.toBuffer(formData.qrPayload, {
    type: 'png', margin: 1, width: 290, errorCorrectionLevel: 'M',
  });
  const qrImage = await loadImage(qrBuffer);

  const frente = createCanvas(CIN_W, CIN_H);
  drawFront(frente.getContext('2d'), formData, photo);

  const verso = createCanvas(CIN_W, CIN_H);
  drawBack(verso.getContext('2d'), formData, qrImage);

  return { frente, verso };
}
