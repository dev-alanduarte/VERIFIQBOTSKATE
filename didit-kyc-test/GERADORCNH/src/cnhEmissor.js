// Diretor-geral / dirigente do DETRAN por UF + rubrica fixa (mesma pra
// sempre, só muda de um estado pro outro). Usado na CNH no bloco
// "ASSINATURA DO EMISSOR".

export const DIRETORES_CNH = {
  AC: "Taynara Martins Barbosa",
  AL: "Marco Antônio de Araújo Fireman",
  AP: "Cassius Clay Lemos Carvalho",
  AM: "Marcos Jânio da Silva Costa",
  BA: "Max Adolfo Passos Mendes",
  CE: "Luciano Linhares Feijão",
  DF: "Marcu Antônio de Souza Bellini",
  ES: "Givaldo Vieira",
  GO: "Odair José Soares",
  MA: "",
  MT: "Gustavo Reis Lobo de Vasconcelos",
  MS: "Rudel Espíndola Trindade Júnior",
  MG: "José dos Passos Teixeira de Andrade",
  PA: "Renata Mirella Freitas Guimarães de Sousa Coelho",
  PB: "Isaías José Dantas Gualberto",
  PR: "Viviane da Paz Carvalho",
  PE: "Vladimir Lacerda Melquiades",
  PI: "Eslin Rebej Dias Gama",
  RJ: "Carlos Eduardo Sarmento da Costa",
  RN: "Jonielson Pereira de Oliveira",
  RS: "Isabel Cristina dos Reis Friski",
  RO: "Sandro Ricardo Rocha dos Santos",
  RR: "Antônio Diego Parente Aragão",
  SC: "Ricardo Miranda Aversa",
  SP: "Eduardo Aggio de Sá",
  SE: "Naleide de Andrade Santos",
  TO: "Hercy Ayres Rodrigues Filho",
};

export const CARGO_EMISSOR = "DIRETOR GERAL";

export function diretorCnh(uf) {
  return DIRETORES_CNH[String(uf || "").toUpperCase()] || "";
}

export function blocoEmissorCnh(uf) {
  const nome = diretorCnh(uf);
  return {
    nomeEmissor: nome ? nome.toUpperCase() : "",
    cargoEmissor: nome ? CARGO_EMISSOR : "",
    assinaturaEmissor: String(uf || "").toUpperCase(),
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFromUf(uf) {
  const sigla = String(uf || "DF").toUpperCase();
  const s = `cnh-rubrica-v2:${sigla}:${diretorCnh(sigla)}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function C(a, b, c, d, e, f) {
  return [a, b, c, d, e, f];
}

export function emissorRubricaSpec(uf) {
  const rnd = mulberry32(seedFromUf(uf));
  const style = Math.floor(rnd() * 9);
  const w = 72 + rnd() * 48;
  const h = 18 + rnd() * 16;
  const rotateDeg = -16 + rnd() * 30;
  const lineWidth = 1.05 + rnd() * 0.85;
  const strokes = [];

  if (style === 0) {
    strokes.push({
      move: [0, h * 0.7],
      curves: [
        C(w * 0.02, -h * 0.15, w * 0.16, -h * 0.1, w * 0.18, h * 0.55),
        C(w * 0.22, h * 1.05, w * 0.34, h * 0.05, w * 0.42, h * 0.5),
        C(w * 0.48, h * 0.95, w * 0.58, h * 0.15, w * 0.68, h * 0.48),
        C(w * 0.82, h * 0.05, w * 0.94, h * 0.55, w, h * 0.38),
      ],
    });
    strokes.push({
      move: [w * 0.2, h * 0.72],
      curves: [C(w * 0.45, h * 0.95, w * 0.7, h * 0.2, w * 0.98, h * 0.5)],
    });
  } else if (style === 1) {
    strokes.push({
      move: [w * 0.28, h * 0.2],
      curves: [
        C(w * 0.02, -h * 0.05, -w * 0.04, h * 0.95, w * 0.3, h * 0.92),
        C(w * 0.55, h * 0.9, w * 0.5, h * 0.25, w * 0.32, h * 0.42),
        C(w * 0.18, h * 0.55, w * 0.4, h * 0.7, w * 0.62, h * 0.55),
        C(w * 0.82, h * 0.35, w * 0.92, h * 0.62, w * 1.02, h * 0.48),
      ],
    });
  } else if (style === 2) {
    const p = 3 + Math.floor(rnd() * 2);
    const curves = [];
    let x = 0;
    for (let i = 0; i < p; i += 1) {
      const lw = w * (0.16 + rnd() * 0.06);
      curves.push(C(x + lw * 0.3, -h * (0.05 + rnd() * 0.2), x + lw * 0.35, h * (0.85 + rnd() * 0.2), x + lw, h * 0.55));
      x += lw * 0.85;
    }
    curves.push(C(x + 12, h * 0.1, x + 22, h * 0.95, x + 36, h * 0.4));
    strokes.push({ move: [0, h * 0.6], curves });
  } else if (style === 3) {
    strokes.push({
      move: [w * 0.08, h * 0.45],
      curves: [
        C(w * 0.08, -h * 0.2, w * 0.42, -h * 0.15, w * 0.4, h * 0.45),
        C(w * 0.38, h * 1.05, w * 0.06, h * 1.0, w * 0.12, h * 0.5),
        C(w * 0.22, h * 0.15, w * 0.55, h * 0.2, w * 0.58, h * 0.52),
        C(w * 0.72, h * 0.1, w * 0.9, h * 0.7, w * 1.05, h * 0.42),
      ],
    });
  } else if (style === 4) {
    strokes.push({
      move: [0, h * 0.35],
      curves: [
        C(w * 0.12, h * 1.05, w * 0.22, h * 0.05, w * 0.34, h * 0.62),
        C(w * 0.46, h * 1.1, w * 0.54, -h * 0.05, w * 0.68, h * 0.55),
        C(w * 0.8, h * 0.95, w * 0.9, h * 0.15, w, h * 0.5),
      ],
    });
    if (rnd() > 0.35) {
      strokes.push({
        move: [w * 0.08, h * 0.78],
        curves: [C(w * 0.4, h * 0.55, w * 0.7, h * 0.9, w * 0.97, h * 0.62)],
      });
    }
  } else if (style === 5) {
    strokes.push({
      move: [w * 0.22, h * 0.08],
      curves: [
        C(w * 0.55, -h * 0.2, w * 0.5, h * 0.55, w * 0.22, h * 0.5),
        C(-0.02 * w, h * 0.46, w * 0.05, h * 1.05, w * 0.38, h * 0.88),
        C(w * 0.7, h * 0.7, w * 0.85, h * 0.25, w * 1.04, h * 0.46),
      ],
    });
  } else if (style === 6) {
    strokes.push({
      move: [w * 0.05, h * 0.25],
      curves: [
        C(w * 0.0, h * 0.9, w * 0.25, h * 1.05, w * 0.4, h * 0.45),
        C(w * 0.52, -h * 0.05, w * 0.6, h * 0.7, w * 0.85, h * 0.4),
        C(w * 0.95, h * 0.25, w * 0.98, h * 0.55, w * 1.08, h * 0.48),
      ],
    });
  } else if (style === 7) {
    strokes.push({
      move: [0, h * 0.55],
      curves: [
        C(w * 0.15, h * 0.05, w * 0.25, h * 0.95, w * 0.4, h * 0.4),
        C(w * 0.52, -h * 0.1, w * 0.62, h * 0.9, w * 0.78, h * 0.45),
        C(w * 0.9, h * 0.15, w * 0.96, h * 0.6, w * 1.05, h * 0.4),
      ],
    });
    strokes.push({
      move: [w * 0.12, h * 0.2],
      curves: [C(w * 0.35, h * 0.85, w * 0.55, h * 0.15, w * 0.88, h * 0.7)],
    });
  } else {
    strokes.push({
      move: [0, h * 0.5],
      curves: [
        C(w * 0.08, -h * 0.25, w * 0.18, h * 1.05, w * 0.28, h * 0.5),
        C(w * 0.38, h * 0.05, w * 0.45, h * 0.7, w * 0.55, h * 0.42),
        C(w * 0.78, h * 0.08, w * 0.9, h * 0.55, w * 1.12, h * 0.36),
      ],
    });
    strokes.push({
      move: [w * 0.3, h * 0.68],
      curves: [C(w * 0.55, h * 0.85, w * 0.85, h * 0.3, w * 1.1, h * 0.52)],
    });
  }

  return { strokes, rotateDeg, lineWidth };
}

export function emissorRubricaStrokes(uf) {
  return emissorRubricaSpec(uf).strokes;
}

export function emissorRubricaSvg(uf) {
  const { strokes, rotateDeg, lineWidth } = emissorRubricaSpec(uf);
  const d = strokes
    .map((stroke) => {
      let path = `M ${stroke.move[0].toFixed(2)} ${stroke.move[1].toFixed(2)}`;
      stroke.curves.forEach((c) => {
        path += ` C ${c[0].toFixed(2)} ${c[1].toFixed(2)}, ${c[2].toFixed(2)} ${c[3].toFixed(2)}, ${c[4].toFixed(2)} ${c[5].toFixed(2)}`;
      });
      return path;
    })
    .join(" ");
  return { d, rotateDeg, lineWidth };
}

export function emissorRubricaSvgPath(uf) {
  return emissorRubricaSvg(uf).d;
}

export function drawEmissorRubrica(ctx, uf, x, y, ink = "#2a2926") {
  const { strokes, rotateDeg, lineWidth } = emissorRubricaSpec(uf);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rotateDeg * Math.PI) / 180);
  ctx.strokeStyle = ink;
  ctx.fillStyle = "transparent";
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  strokes.forEach((stroke) => {
    ctx.beginPath();
    ctx.moveTo(stroke.move[0], stroke.move[1]);
    stroke.curves.forEach((c) => ctx.bezierCurveTo(c[0], c[1], c[2], c[3], c[4], c[5]));
    ctx.stroke();
  });
  ctx.restore();
}
