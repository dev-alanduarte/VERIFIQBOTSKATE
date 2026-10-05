import {
  Download,
  Loader2,
  RotateCcw,
  Save,
  Search,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { blocoEmissorCnh, drawEmissorRubrica, emissorRubricaSvg } from "./cnhEmissor";

const DEFAULT_TEXT_POSITIONS = {
  nome: { x: 72, y: 156 },
  habilitacao: { x: 556, y: 156 },
  dataNascimento: { x: 312, y: 195 },
  dataEmissao: { x: 312, y: 220 },
  validade: { x: 446, y: 220 },
  categoria: { x: 618, y: 208 },
  docIdentidade: { x: 312, y: 248 },
  cpf: { x: 312, y: 276 },
  registro: { x: 446, y: 276 },
  catHab: { x: 618, y: 272 },
  nacionalidade: { x: 312, y: 312 },
  filiacao: { x: 312, y: 350 },
  filiacaoMae: { x: 312, y: 372 },
  assinaturaPortador: { x: 88, y: 436 },
  numeroEspelho: { x: 32, y: 178 },
  numeroEspelhosegundo: { x: 32, y: 638 },
  dataCatB: { x: 270, y: 642 },
  dataCatD: { x: 542, y: 552 },
  local: { x: 118, y: 856 },
  assinaturaEmissor: { x: 530, y: 758 },
  nomeEmissor: { x: 590, y: 798 },
  cargoEmissor: { x: 590, y: 822 },
  codSeguranca: { x: 528, y: 846 },
  numeroFormulario: { x: 528, y: 862 },
};

const CNH_RED_FIELDS = new Set(["registro", "validade", "catHab"]);
const CNH_BOLD_FIELDS = new Set(["registro", "validade", "nomeEmissor", "cargoEmissor"]);
const CNH_SIGNATURE_FIELDS = new Set(["assinaturaPortador"]);
const CNH_SIGNATURE_MAX_WIDTH = { assinaturaPortador: 205, assinaturaEmissor: 210 };
const CNH_WRAP_FIELDS = new Set(["nomeEmissor"]);
const CNH_CENTER_FIELDS = new Set(["nomeEmissor", "cargoEmissor"]);
const CNH_SIGNATURE_FONT = 20;
const CNH_SIGNATURE_MIN_FONT = 8;
const SIGNATURE_INK = "#2a2926";
const CNH_FIELD_FONT_SIZES = {
  nome: 16,
  habilitacao: 17,
  dataNascimento: 17,
  dataEmissao: 17,
  validade: 17,
  categoria: 34,
  docIdentidade: 17,
  cpf: 17,
  registro: 17,
  catHab: 24,
  nacionalidade: 17,
  filiacao: 17,
  filiacaoMae: 17,
  local: 17,
  dataCatB: 16,
  dataCatD: 16,
  codSeguranca: 15,
  numeroFormulario: 15,
  numeroEspelho: 32,
  numeroEspelhosegundo: 32,
  nomeEmissor: 10,
  cargoEmissor: 9,
};

const DEFAULT_IMAGE_POSITION = {
  x: 0,
  y: 0,
  scale: 1,
  rotate: 0,
};

const PHOTO_BOX = { left: 102, top: 190, width: 164, height: 234 };

// Moldes em public/cnhmoldes/ "<UF>.jpg", recortados de
// public/todos os estados/ e normalizados em 1400x1960px.
const MOLDES_LIST = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
];
const MOLDES_MAPEAVEIS = new Set(MOLDES_LIST);

// Estados sem molde próprio caem no sorteio entre os 27 arquivos.
// Resolvido UMA vez por consulta (em fetchCnhData) e guardado em estado —
// nunca sorteado de novo a cada render, senão a prévia na tela e o
// documento exportado poderiam sair com moldes diferentes entre si.
const resolveMoldeArquivo = (uf) => {
  const sigla = String(uf || "").toUpperCase();
  if (MOLDES_MAPEAVEIS.has(sigla)) return sigla;
  return MOLDES_LIST[Math.floor(Math.random() * MOLDES_LIST.length)];
};

const getMoldeUrl = (arquivo) => `/cnhmoldes/${arquivo}.jpg`;

// --- RG (Carteira de Identidade) ---
// Usado como alternativa quando a consulta não retorna CNH (array "cnh"
// vazio ou sem NUMERO_CNH) — nesse caso geramos um RG em vez de uma CNH.
// Moldes em public/rgmoldes/, já normalizados para "<UF>.jpg" (mesma
// resolução nativa em todos: 487x672px). Só falta o DF nesse conjunto —
// MG/RJ/RS/SP voltaram a ter molde próprio (mesmo registro dos demais,
// conferido visualmente) e saíram do resolveRgMoldeArquivo/sorteio aleatório.
const RG_MOLDES_LIST = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
];
const RG_MOLDES_DISPONIVEIS = new Set(RG_MOLDES_LIST);

const resolveRgMoldeArquivo = (uf) => {
  const sigla = String(uf || "").toUpperCase();
  if (RG_MOLDES_DISPONIVEIS.has(sigla)) return sigla;
  return RG_MOLDES_LIST[Math.floor(Math.random() * RG_MOLDES_LIST.length)];
};

const getRgMoldeUrl = (arquivo) => `/rgmoldes/${arquivo}.jpg`;

// Posições medidas diretamente no molde real (487x672px), usando o AC.jpg
// como referência — é o layout comum aos 22 moldes que sobraram em
// public/rgmoldes/ (SP/MG/RJ/RS tinham um desenho diferente, calibrado antes,
// mas foram removidos da pasta). "dataNascimento"/"naturalidade" e
// "registroGeral"/"local"/"dataExpedicao" dividem linhas muito apertadas
// (só ~13px entre um label e o próximo), por isso usam fonte reduzida — ver
// RG_COMPACT_FIELDS abaixo.
const DEFAULT_RG_TEXT_POSITIONS = {
  nome: { x: 245, y: 110 },
  filiacao: { x: 290, y: 145 },
  dataNascimento: { x: 193, y: 218 },
  naturalidade: { x: 318, y: 218 },
  // Sempre logo abaixo de "dataNascimento" (mesmo x, +26px) — mesmo offset
  // calibrado no gerador do servidor (src/services/documentGenerator.js).
  orgaoEmissor: { x: 193, y: 240 },
  assinaturaIdentificado: { x: 200, y: 265 },
  cpf: { x: 78, y: 378 },
  registroGeral: { x: 40, y: 409 },
  local: { x: 250, y: 409 },
  dataExpedicao: { x: 345, y: 409 },
  registroCivil: { x: 170, y: 420 },
};

// Campo que fica muito comprido em fonte normal — a matrícula no formato
// oficial (com "Matrícula " + 9 grupos de dígitos) não cabe na largura do
// cartão em 11px, precisa da fonte compacta.
const RG_COMPACT_FIELDS = new Set(["registroCivil"]);

// Tamanhos de fonte que fogem do padrão (11px normal / 8px compacto acima):
// "registroGeral"/"local"/"dataExpedicao" pedidos explicitamente em 10px, e
// "naturalidade" menor (linha "DATA DE NASCIMENTO / NATURALIDADE" também é
// apertada, e o valor deixou de incluir a UF, então nem precisava do tamanho
// grande padrão).
const RG_FIELD_FONT_SIZES = {
  registroGeral: 10,
  local: 10,
  dataExpedicao: 10,
  naturalidade: 9,
  dataNascimento: 10,
  orgaoEmissor: 9,
};

// Largura de quebra de linha (em px, não em "ch") de cada campo que estoura
// pra várias linhas — em px porque é o espaço físico disponível até a borda
// do molde que não muda, enquanto "ch" depende do tamanho da fonte (e por
// isso quebrava errado ao reduzir o fontSize). "nome" começa em x=120 (bem
// mais espaço até a borda direita) e "filiação" em x=285 (bem mais estreito).
const RG_WRAP_MAX_PX = { nome: 340, filiacao: 175 };

// Efeito "tinta absorvida pelo papel": blend mode multiply + leve blur +
// preto levemente translúcido em vez de #000 sólido, pra imitar tinta de
// impressora se misturando à textura do molde em vez de ficar "colada" por
// cima dele. O campo de número de documento de identidade da CNH
// (docIdentidade / DNI) recebe um blur mais forte e opacidade reduzida,
// simulando desgaste/borrão físico do documento original — os demais
// campos (incluindo registroGeral do RG) usam só o blur leve padrão.
const INK_COLOR = "rgba(20, 20, 20, 0.58)";
const ESPELHO_INK = "#5a554e";
const INK_BLUR = "blur(0.4px)";
const WORN_BLUR = "blur(0.9px)";
const WORN_OPACITY = 0.8;

// Recompressão JPEG uniforme na imagem final (fundo + foto + texto já
// compostos) para dar aparência de foto/scan de baixa qualidade — aplicada
// por igual na imagem inteira, não só ao redor do texto, então não cria
// uma assinatura de compressão diferente nas áreas com texto.
const EXPORT_JPEG_QUALITY = 0.8;
const WORN_FIELDS = new Set();

// Blur bem leve na foto do titular, pra combinar com o restante do
// documento "envelhecido" (texto e imagem final já usam o mesmo tipo de
// suavização).
const PHOTO_BLUR = "blur(0.1px)";
const PHOTO_OPACITY = 0.75;

const getInkStyle = (field) => {
  const isWorn = WORN_FIELDS.has(field);
  return {
    mixBlendMode: "multiply",
    filter: isWorn ? WORN_BLUR : INK_BLUR,
    opacity: isWorn ? WORN_OPACITY : 1,
  };
};

// Limite de caracteres do nome no documento (CNH e RG) — por mais que a API
// devolva um nome maior, no documento (e na assinatura, que reaproveita o
// mesmo valor) só entram os primeiros 33 caracteres.
const MAX_NOME_LENGTH = 42;
const truncateNome = (nome) => {
  const value = String(nome || "").trim();
  if (value.length <= MAX_NOME_LENGTH) return value;
  const sliced = value.slice(0, MAX_NOME_LENGTH);
  const lastSpace = sliced.lastIndexOf(" ");
  return (lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced).trimEnd();
};

const NOME_PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e", "di", "del"]);
const formatAssinatura = (nome) =>
  String(nome || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => {
      if (i > 0 && NOME_PARTICULAS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");

const formatRgAssinatura = (nome) => String(nome || "").trim().toLowerCase();

const overlaySignatureCtx =
  typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;

const signatureHandFeel = (text) => {
  let h = 0;
  for (const ch of String(text)) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  const deg = -2.2 - (h % 11) / 10;
  return {
    rotate: (deg * Math.PI) / 180,
    rotateDeg: deg,
    scaleX: 0.97 + (h % 7) / 100,
    scaleY: 0.93 + ((h >> 4) % 9) / 100,
  };
};

const overlaySignatureFontPx = (text, field) => {
  const maxWidth = CNH_SIGNATURE_MAX_WIDTH[field] ?? 205;
  if (!overlaySignatureCtx) return CNH_SIGNATURE_FONT;
  const fontFamily = '"Dancing Script", cursive';
  let size = CNH_SIGNATURE_FONT;
  while (size > CNH_SIGNATURE_MIN_FONT) {
    overlaySignatureCtx.font = `normal 700 ${size}px ${fontFamily}`;
    if (overlaySignatureCtx.measureText(text).width <= maxWidth) return size;
    size -= 0.25;
  }
  return CNH_SIGNATURE_MIN_FONT;
};

const overlayRgSignatureFontPx = (text) => {
  if (!overlaySignatureCtx) return 22;
  const fontFamily = '"Bimbo"';
  let size = 22;
  while (size > CNH_SIGNATURE_MIN_FONT) {
    overlaySignatureCtx.font = `normal 400 ${size}px ${fontFamily}`;
    if (overlaySignatureCtx.measureText(String(text || "").toLowerCase()).width <= 200) return size;
    size -= 0.25;
  }
  return CNH_SIGNATURE_MIN_FONT;
};

const DEFAULT_RG_IMAGE_POSITION = {
  x: 0,
  y: 0,
  scale: 1,
  rotate: 0,
};

const CNHGenerator = () => {
  const [formData, setFormData] = useState({
    nome: "NOME DO CONDUTOR",
    docIdentidade: "00.000.000-0 SSP/DF",
    cpf: "000.000.000-00",
    dataNascimento: "01/01/1990 BRASILIA/DF",
    filiacao: "NOME DA MAE",
    filiacaoMae: "",
    registro: "1234567890",
    validade: "01/01/2030",
    habilitacao: "01/01/2010",
    categoria: "",
    catHab: "B",
    nacionalidade: "BRASILEIRO",
    numeroEspelho: "1234567890",
    numeroEspelhosegundo: "1234567890",
    local: "BRASILIA, DF",
    dataEmissao: "01/01/2024",
    dataCatB: "01/01/2030",
    dataCatD: "",
    assinaturaPortador: "Nome do Condutor",
    ...blocoEmissorCnh("DF"),
    codSeguranca: "20808811480",
    numeroFormulario: "DF159915880",
  });

  const [textPositions, setTextPositions] = useState(DEFAULT_TEXT_POSITIONS);
  const [moldeArquivo, setMoldeArquivo] = useState("DF");
  const [image, setImage] = useState(null);
  const [imgPos, setImgPos] = useState(DEFAULT_IMAGE_POSITION);
  const [cpfInput, setCpfInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);

  // "cnh" (padrão) ou "rg" — vira "rg" automaticamente quando a consulta não
  // retorna nenhum registro de CNH (array "cnh" vazio ou sem NUMERO_CNH).
  const [documentType, setDocumentType] = useState("cnh");
  const [rgFormData, setRgFormData] = useState({
    nome: "NOME DO TITULAR",
    filiacao: "NOME DOS PAIS",
    dataNascimento: "01/01/1990",
    naturalidade: "CIDADE",
    orgaoEmissor: "SSP",
    cpf: "000.000.000-00",
    registroGeral: "00000000",
    local: "UF",
    dataExpedicao: "01/01/2024",
    registroCivil: "Matrícula 000000.01.55.1990.1.00000.000.0000000.00",
    assinaturaIdentificado: "nome do titular",
  });
  const [rgTextPositions, setRgTextPositions] = useState(
    DEFAULT_RG_TEXT_POSITIONS,
  );
  const [rgMoldeArquivo, setRgMoldeArquivo] = useState("AC");
  const [rgImgPos, setRgImgPos] = useState(DEFAULT_RG_IMAGE_POSITION);
  const [bimboReady, setBimboReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const face = new FontFace(
      "Bimbo",
      "url(/fonts/fontescnh/bimbo-trial.ttf) format('truetype')",
    );
    face
      .load()
      .then((loaded) => {
        document.fonts.add(loaded);
        if (!cancelled) setBimboReady(true);
      })
      .catch((error) => {
        console.warn("Não foi possível carregar a fonte Bimbo:", error);
        if (!cancelled) setBimboReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const fileInputRef = useRef(null);

  // Cada UF tem seu próprio arquivo de config (public/cnhconfig/config<UF>.js),
  // escrito pelo botão "Salvar Config Estado" (endpoint /save-config no vite.config.js).
  // Recarrega sempre que o estado selecionado muda — inclusive no mount, já que
  // moldeArquivo já começa com um valor — pra puxar o config daquele estado
  // específico em vez de um config.json global único.
  useEffect(() => {
    const loadCnhConfig = async () => {
      try {
        const mod = await import(
          /* @vite-ignore */ `/cnhconfig/config${moldeArquivo}.js?t=${Date.now()}`
        );
        const config = mod.default;
        if (config?.textPositions)
          setTextPositions((current) => ({
            ...current,
            ...config.textPositions,
          }));
        if (config?.imgPos)
          setImgPos((current) => ({ ...current, ...config.imgPos }));
      } catch (error) {
        console.warn(`Erro ao carregar config da CNH (${moldeArquivo}):`, error);
      }
    };
    loadCnhConfig();
  }, [moldeArquivo]);

  useEffect(() => {
    setFormData((prev) => ({ ...prev, ...blocoEmissorCnh(moldeArquivo) }));
  }, [moldeArquivo]);

  useEffect(() => {
    const loadRgConfig = async () => {
      try {
        const mod = await import(
          /* @vite-ignore */ `/rgconfig/config${rgMoldeArquivo}.js?t=${Date.now()}`
        );
        const config = mod.default;
        if (config?.rgTextPositions)
          setRgTextPositions((current) => ({
            ...current,
            ...config.rgTextPositions,
          }));
        if (config?.rgImgPos)
          setRgImgPos((current) => ({ ...current, ...config.rgImgPos }));
      } catch (error) {
        console.warn(`Erro ao carregar config do RG (${rgMoldeArquivo}):`, error);
      }
    };
    loadRgConfig();
  }, [rgMoldeArquivo]);

  const generateRandomRG = () => {
    const num = Math.floor(Math.random() * 10000000)
      .toString()
      .padStart(7, "0");
    const digito = Math.floor(Math.random() * 9);
    return `${num}${digito}`;
  };

  const generateRandomDate = (startYear, endYear) => {
    const year =
      Math.floor(Math.random() * (endYear - startYear + 1)) + startYear;
    const month = String(Math.floor(Math.random() * 12) + 1).padStart(2, "0");
    const day = String(Math.floor(Math.random() * 28) + 1).padStart(2, "0");
    return `${day}/${month}/${year}`;
  };

  const generateRandomEspelho = () => {
    return Math.floor(Math.random() * 10000000000)
      .toString()
      .padStart(10, "0");
  };

  const getRandomOrgao = () => {
    const orgaos = ["SSP", "DETRAN"];
    return orgaos[Math.floor(Math.random() * orgaos.length)];
  };

  // Só pro RG (a CNH usa getRandomOrgao acima) — sorteado quando a NomadPay não
  // tem ORGAO_EMISSOR real pra esse CPF.
  const getRandomRgOrgao = () => {
    const orgaos = ["SSP", "SDS", "SESP", "SEJUSP", "PC"];
    return orgaos[Math.floor(Math.random() * orgaos.length)];
  };

  const formatCpf = (value) => {
    const digits = (value || "").replace(/\D/g, "").slice(0, 11);
    return digits
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  };

  const firstValue = (obj, keys, fallback = "") => {
    for (const key of keys) {
      const value = obj?.[key];
      if (value != null && String(value).trim() && String(value).trim() !== "SEM RESULTADO") {
        return String(value).trim();
      }
    }
    return fallback;
  };

  const addYearsMinusOneDay = (dateStr, years) => {
    const match = String(dateStr).match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!match) return "";
    const date = new Date(Number(match[3]) + years, Number(match[2]) - 1, Number(match[1]));
    date.setDate(date.getDate() - 1);
    const dd = String(date.getDate()).padStart(2, "0");
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    return `${dd}/${mm}/${date.getFullYear()}`;
  };

  const formatNaturalidade = (d, endereco, ufCnh) => {
    const raw = firstValue(
      d,
      ["NATURALIDADE", "CIDADE_NASCIMENTO", "MUNICIPIO_NASCIMENTO", "NASC_CIDADE"],
      endereco?.CIDADE || "",
    );
    if (!raw) return ufCnh || "";
    const upper = raw.toUpperCase().replace(/\s+/g, " ").trim();
    if (upper.includes("/")) return upper;
    const ufNasc = firstValue(d, ["UF_NASCIMENTO", "NATURALIDADE_UF"], ufCnh);
    const city = upper.replace(/\s*-\s*[A-Z]{2}$/, "");
    return ufNasc ? `${city}/${ufNasc}` : city;
  };

  const parseCategorias = (cnh) => {
    const raw = firstValue(cnh, ["CATEGORIA", "CAT", "CATEGORIA_ATUAL", "CAT_HAB", "CATEGORIAS"], "B");
    const letters = [...new Set(String(raw).toUpperCase().replace(/[^A-E]/g, "").split(""))];
    const categoria = letters[letters.length - 1] || "B";
    const catHab = letters[0] || categoria;
    return { categoria, catHab, letters };
  };

  const nacionalidadeFrom = (d) => {
    return String(d.SEXO || "").toUpperCase().startsWith("F") ? "BRASILEIRA" : "BRASILEIRO";
  };

  // Monta um número de Matrícula de Registro Civil (padrão CNSC/CRC, 32
  // dígitos separados por ponto) plausível: cartório(6).acervo(2).serviço(2)
  // .ano(4).livro-tipo(1).livro(5).folha(3).termo(7).DV(2). Não vem da API
  // (não existe fonte pra isso), então é só um número com aparência real,
  // ancorado no ano de nascimento quando disponível.
  const generateRandomRegistroCivil = (anoReferencia) => {
    const cartorio = String(Math.floor(Math.random() * 900000) + 100000);
    const acervo = "01";
    const servico = "55"; // 55 = registro de nascimento
    const ano = anoReferencia || String(1970 + Math.floor(Math.random() * 40));
    const tipoLivro = "1";
    const livro = String(Math.floor(Math.random() * 99999) + 1).padStart(
      5,
      "0",
    );
    const folha = String(Math.floor(Math.random() * 999) + 1).padStart(3, "0");
    const termo = String(Math.floor(Math.random() * 9999999) + 1).padStart(
      7,
      "0",
    );
    const dv = String(Math.floor(Math.random() * 100)).padStart(2, "0");
    return `Matrícula ${cartorio}.${acervo}.${servico}.${ano}.${tipoLivro}.${livro}.${folha}.${termo}.${dv}`;
  };

  const fetchCnhData = async () => {
    if (!cpfInput) return;
    setIsLoading(true);
    try {
      const cpfDigits = cpfInput.replace(/\D/g, "");
      const response = await fetch(`/api/v1?cpf=${cpfDigits}`);
      const result = await response.json();

      if (result.success && result.data) {
        const p = result.data.pessoa;
        const d = p.dados || {};
        const cnh = p.cnh && p.cnh[0] ? p.cnh[0] : {};
        const nome = truncateNome(d.NOME || "NOME NÃO ENCONTRADO");
        const endereco = p.enderecos && p.enderecos[0];
        const uf = endereco && endereco.UF ? endereco.UF : "DF";
        const local = endereco ? `${endereco.CIDADE} - ${uf}` : "BRASÍLIA - DF";

        // Sem nenhum registro de CNH (array vazio ou sem NUMERO_CNH) não dá
        // pra gerar uma CNH de verdade — gera um RG (Carteira de Identidade)
        // no lugar, puxando o molde pela UF do endereço.
        const temCnh = Boolean(
          cnh.NUMERO_CNH && cnh.NUMERO_CNH !== "SEM RESULTADO",
        );

        if (!temCnh) {
          setDocumentType("rg");
          setRgMoldeArquivo(resolveRgMoldeArquivo(uf));

          const anoNascimento =
            d.NASC && d.NASC !== "SEM RESULTADO" ? d.NASC.split("/")[2] : null;

          setRgFormData({
            nome,
            filiacao: d.NOME_MAE || "NOME DA MÃE NÃO ENCONTRADO",
            dataNascimento:
              d.NASC && d.NASC !== "SEM RESULTADO" ? d.NASC : "01/01/1990",
            naturalidade: endereco ? endereco.CIDADE : "BRASÍLIA", // só a cidade, sem "- UF"
            orgaoEmissor:
              d.ORGAO_EMISSOR && d.ORGAO_EMISSOR !== "SEM RESULTADO"
                ? d.ORGAO_EMISSOR
                : getRandomRgOrgao(),
            cpf: formatCpf(d.CPF || cpfInput),
            registroGeral:
              d.RG && d.RG !== "SEM RESULTADO" ? d.RG : generateRandomRG(),
            local: uf, // no RG esse campo é só a UF (ex.: "SP"), não "CIDADE - UF"
            dataExpedicao: generateRandomDate(2017, 2022),
            registroCivil: generateRandomRegistroCivil(anoNascimento),
            assinaturaIdentificado: formatRgAssinatura(nome),
          });
          return;
        }

        setDocumentType("cnh");
        const rg = d.RG && d.RG !== "SEM RESULTADO" ? d.RG : generateRandomRG();
        const emissor = `${getRandomOrgao()}/${uf}`;
        const ufCnh = cnh.SIGLA_UF || uf;
        setMoldeArquivo(resolveMoldeArquivo(ufCnh));
        const nasc = firstValue(d, ["NASC"], "01/01/1990");
        const naturalidade = formatNaturalidade(d, endereco, ufCnh);
        const emissao = firstValue(cnh, ["DATA_EMISSAO"], generateRandomDate(2021, 2025));
        const validade = firstValue(
          cnh,
          ["DATA_VALIDADE", "VALIDADE"],
          addYearsMinusOneDay(emissao, 10) || "01/01/2030",
        );
        const habilitacao = firstValue(
          cnh,
          ["DATA_PRIMEIRA_HABILITACAO", "PRIMEIRA_HABILITACAO", "DATA_HABILITACAO"],
          generateRandomDate(2011, 2016),
        );
        const { categoria, catHab, letters } = parseCategorias(cnh);
        const registro = cnh.NUMERO_CNH;
        const espelho = generateRandomEspelho();
        const mae = firstValue(d, ["NOME_MAE", "NOME_DA_MAE", "MAE"], "NOME DA MÃE NÃO ENCONTRADO");
        const localCnh = endereco ? `${String(endereco.CIDADE).toUpperCase()}, ${ufCnh}` : "BRASÍLIA, DF";

        setFormData({
          nome,
          docIdentidade: `${rg} ${emissor}`,
          cpf: formatCpf(d.CPF || cpfInput),
          dataNascimento: naturalidade ? `${nasc} ${naturalidade}` : nasc,
          filiacao: mae,
          registro,
          validade,
          habilitacao,
          categoria: "",
          catHab,
          nacionalidade: nacionalidadeFrom(d),
          numeroEspelho: espelho,
          numeroEspelhosegundo: espelho,
          local: localCnh,
          dataEmissao: emissao,
          dataCatB: letters.includes("B") ? validade : "",
          dataCatD: letters.includes("D") ? validade : "",
          assinaturaPortador: formatAssinatura(nome),
          ...blocoEmissorCnh(ufCnh),
          codSeguranca: String(Math.floor(10000000000 + Math.random() * 90000000000)),
          numeroFormulario: `${ufCnh}${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`,
        });
      }
    } catch (error) {
      console.error("Erro na API:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const savePositions = async () => {
    if (isSavingConfig) return;
    setIsSavingConfig(true);
    try {
      const isRg = documentType === "rg";
      const uf = isRg ? rgMoldeArquivo : moldeArquivo;
      const body = isRg
        ? { documentType, uf, rgTextPositions, rgImgPos }
        : { documentType, uf, textPositions, imgPos };

      const response = await fetch("/save-config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const raw = await response.text();
      let result;
      try {
        result = JSON.parse(raw);
      } catch {
        throw new Error(
          `O servidor não devolveu JSON (${response.status}). Reinicie o npm run dev.`,
        );
      }

      if (!response.ok || !result.success) {
        throw new Error(result.error || `Falha ao salvar config (${response.status})`);
      }
      alert(`Config de ${uf} salva em ${result.file}`);
    } catch (error) {
      console.error("Erro ao salvar config do estado:", error);
      alert("Erro ao salvar a config do estado. Veja o console para detalhes.");
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleImageUpload = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => setImage(e.target?.result ?? null);
    reader.readAsDataURL(file);
  };

  const handleDrag = (event, type, field = null) => {
    event.preventDefault();
    const isRg = documentType === "rg";
    const currentPosition =
      type === "img"
        ? isRg
          ? rgImgPos
          : imgPos
        : isRg
          ? rgTextPositions[field]
          : textPositions[field];
    if (!currentPosition) return;

    const startMouseX = event.clientX;
    const startMouseY = event.clientY;
    const startPositionX = currentPosition.x;
    const startPositionY = currentPosition.y;

    const handleMouseMove = (moveEvent) => {
      const newX = startPositionX + (moveEvent.clientX - startMouseX);
      const newY = startPositionY + (moveEvent.clientY - startMouseY);

      if (type === "img") {
        if (isRg) setRgImgPos((current) => ({ ...current, x: newX, y: newY }));
        else setImgPos((current) => ({ ...current, x: newX, y: newY }));
        return;
      }
      if (isRg)
        setRgTextPositions((current) => ({
          ...current,
          [field]: { x: newX, y: newY },
        }));
      else
        setTextPositions((current) => ({
          ...current,
          [field]: { x: newX, y: newY },
        }));
    };

    const handleMouseUp = () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
  };

  const changeImageScale = (amount) => {
    if (documentType === "rg") {
      setRgImgPos((current) => ({
        ...current,
        scale: Math.max(0.1, Number((current.scale + amount).toFixed(1))),
      }));
      return;
    }
    setImgPos((current) => ({
      ...current,
      scale: Math.max(0.1, Number((current.scale + amount).toFixed(1))),
    }));
  };

  const changeImageRotation = (amount) => {
    if (documentType === "rg") {
      setRgImgPos((current) => ({
        ...current,
        rotate: current.rotate + amount,
      }));
      return;
    }
    setImgPos((current) => ({ ...current, rotate: current.rotate + amount }));
  };

  // A divisória real entre frente e verso no molde NÃO fica exatamente na
  // metade do canvas — medindo o vão em branco entre a caixa "1ª HABILITAÇÃO"
  // e a caixa "OBSERVAÇÕES" em vários moldes (MG, BA, DF, AC, RS, PR), o meio
  // do vão sempre cai perto de 52% da altura total, nunca em 50%. Cortar
  // exatamente no meio deixava a frente quase sem margem embaixo (só ~17px)
  // e o verso com uma sobra enorme em branco no topo (~91px). Esse fator
  // centraliza o corte no vão de verdade, para as duas metades saírem com
  // margem parecida.
  const SPLIT_RATIO = 0.51;

  // Molde de RG: as duas imagens completas (frente/verso) já vêm com uma
  // margem em branco própria dentro do mesmo arquivo, quase perfeitamente
  // centralizada (medido no molde de SP, 487x672: banner "CARTEIRA DE
  // IDENTIDADE" termina em y=325, banner "LEI Nº 7.116" começa em y=339 —
  // meio do vão em 332/672 = 0.494).
  const RG_SPLIT_RATIO = 0.494;

  const cropCanvasHalf = (sourceCanvas, half, splitRatio = SPLIT_RATIO) => {
    const splitY = Math.round(sourceCanvas.height * splitRatio);
    const topHeight = splitY;
    const bottomHeight = sourceCanvas.height - splitY;
    const height = half === "bottom" ? bottomHeight : topHeight;

    const half_canvas = document.createElement("canvas");
    half_canvas.width = sourceCanvas.width;
    half_canvas.height = height;

    const ctx = half_canvas.getContext("2d");
    const sy = half === "bottom" ? splitY : 0;
    ctx.drawImage(
      sourceCanvas,
      0,
      sy,
      sourceCanvas.width,
      height,
      0,
      0,
      sourceCanvas.width,
      height,
    );

    return half_canvas.toDataURL("image/jpeg", EXPORT_JPEG_QUALITY);
  };

  const loadImage = (src) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  const wrapText = (ctx, text, maxWidth) => {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    words.forEach((word) => {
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
  };

  const CNH_LETTER_SPACING = -0.8;
  const ESPELHO_LETTER_SPACING = 0.6;

  const measureCnhText = (ctx, text) => {
    if (!text) return 0;
    let width = 0;
    for (const ch of text) width += ctx.measureText(ch).width;
    return width + CNH_LETTER_SPACING * Math.max(0, [...text].length - 1);
  };

  const fitCnhSignatureSize = (ctx, text, fontFamily, maxWidth) => {
    let size = CNH_SIGNATURE_FONT;
    while (size > CNH_SIGNATURE_MIN_FONT) {
      ctx.font = `normal 700 ${size}px ${fontFamily}`;
      if (ctx.measureText(text).width <= maxWidth) return size;
      size -= 0.25;
    }
    ctx.font = `normal 700 ${CNH_SIGNATURE_MIN_FONT}px ${fontFamily}`;
    return CNH_SIGNATURE_MIN_FONT;
  };

  const drawHandSignature = (ctx, value, x, y, fontFamily, fontSize) => {
    const signed = formatAssinatura(value);
    const feel = signatureHandFeel(signed);
    ctx.save();
    ctx.fillStyle = SIGNATURE_INK;
    ctx.font = `normal 700 ${fontSize}px ${fontFamily}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.translate(x, y);
    ctx.rotate(feel.rotate);
    ctx.scale(feel.scaleX, feel.scaleY);
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(0.6, fontSize * 0.045);
    ctx.strokeStyle = SIGNATURE_INK;
    ctx.strokeText(signed, 0, 0);
    ctx.fillText(signed, 0, 0);
    ctx.restore();
  };

  const fillCnhText = (ctx, text, x, y, strokeWidth = 0) => {
    let cx = x;
    for (const ch of text) {
      if (strokeWidth > 0) {
        ctx.lineJoin = "round";
        ctx.miterLimit = 2;
        ctx.lineWidth = strokeWidth;
        ctx.strokeStyle = ctx.fillStyle;
        ctx.strokeText(ch, cx, y);
      }
      ctx.fillText(ch, cx, y);
      cx += ctx.measureText(ch).width + CNH_LETTER_SPACING;
    }
  };

  const measureEspelhoText = (ctx, text) => {
    if (!text) return 0;
    let width = 0;
    for (const ch of text) width += ctx.measureText(ch).width;
    return width + ESPELHO_LETTER_SPACING * Math.max(0, [...text].length - 1);
  };

  const fillEspelhoText = (ctx, text, x, y) => {
    let cx = x;
    for (const ch of text) {
      ctx.fillText(ch, cx, y);
      cx += ctx.measureText(ch).width + ESPELHO_LETTER_SPACING;
    }
  };

  const wrapCnhText = (ctx, text, maxWidth) => {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let line = "";
    words.forEach((word) => {
      const test = line ? `${line} ${word}` : word;
      if (line && measureCnhText(ctx, test) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    return lines;
  };

  // Desenha o documento manualmente no canvas, replicando exatamente as
  // posições, fontes e tamanhos usados na pré-visualização em HTML/CSS,
  // para garantir alinhamento idêntico ao que aparece na tela.
  const renderDocumentoCanvas = async () => {
    const CANVAS_W = 700;
    const CANVAS_H = 980;
    const RENDER_SCALE = 2;

    const canvas = document.createElement("canvas");
    canvas.width = CANVAS_W * RENDER_SCALE;
    canvas.height = CANVAS_H * RENDER_SCALE;
    const ctx = canvas.getContext("2d");
    ctx.scale(RENDER_SCALE, RENDER_SCALE);

    // fundo (molde da UF selecionada/retornada pela API)
    const bg = await loadImage(getMoldeUrl(moldeArquivo));
    ctx.drawImage(bg, 0, 0, CANVAS_W, CANVAS_H);

    // foto do condutor (replica position: absolute + transform: translate/scale/rotate + object-fit: cover)
    if (image) {
      try {
        const photo = await loadImage(image);
        // Mantido em sincronia com a caixa da prévia em tela (ver comentário lá).
        const box = { ...PHOTO_BOX };
        const centerX = box.left + box.width / 2;
        const centerY = box.top + box.height / 2;

        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.translate(imgPos.x, imgPos.y);
        ctx.scale(imgPos.scale, imgPos.scale);
        ctx.rotate((imgPos.rotate * Math.PI) / 180);

        ctx.beginPath();
        ctx.rect(-box.width / 2, -box.height / 2, box.width, box.height);
        ctx.clip();
        ctx.filter = PHOTO_BLUR;
        ctx.globalAlpha = PHOTO_OPACITY;

        const boxRatio = box.width / box.height;
        const imgRatio = photo.width / photo.height;
        let drawW, drawH;
        if (imgRatio > boxRatio) {
          drawH = box.height;
          drawW = drawH * imgRatio;
        } else {
          drawW = box.width;
          drawH = drawW / imgRatio;
        }
        ctx.drawImage(photo, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      } catch (error) {
        console.warn("Não foi possível desenhar a foto no documento:", error);
      }
    }

    // textos
    const FONT_STACKS = {
      texto: '"CnhTexto", "Arial Narrow", sans-serif',
      espelho: '"Times New Roman", Times, serif',
      assinatura: '"Dancing Script", cursive',
    };

    Object.keys(textPositions).forEach((field) => {
      const pos = textPositions[field];
      const value = String(formData[field] ?? "");
      if (!pos || !value) return;

      const isVertical =
        field === "numeroEspelho" || field === "numeroEspelhosegundo";
      const isRed = CNH_RED_FIELDS.has(field);
      const isSignature = CNH_SIGNATURE_FIELDS.has(field);
      const isWrapping = CNH_WRAP_FIELDS.has(field);
      const isEmissorRubrica = field === "assinaturaEmissor";
      const isCenter = CNH_CENTER_FIELDS.has(field);

      const fontSize = isSignature ? CNH_SIGNATURE_FONT : (CNH_FIELD_FONT_SIZES[field] || 14);
      const fontWeight = CNH_BOLD_FIELDS.has(field) ? 700 : 400;
      const fontFamily = isSignature
          ? FONT_STACKS.assinatura
          : isVertical
            ? FONT_STACKS.espelho
            : FONT_STACKS.texto;
      const strokeWidth = 0;

      ctx.save();
      {
        const isWorn = WORN_FIELDS.has(field);
        ctx.globalCompositeOperation = "multiply";
        ctx.filter = isWorn ? WORN_BLUR : INK_BLUR;
        ctx.globalAlpha = isWorn ? WORN_OPACITY : 1;
      }
      ctx.fillStyle = isVertical ? ESPELHO_INK : isRed ? "rgba(220, 38, 38, 0.92)" : INK_COLOR;
      ctx.font = `normal ${fontWeight} ${fontSize}px ${fontFamily}`;
      ctx.textAlign = isCenter ? "center" : "left";

      if (isVertical) {
        const columnHeight = measureEspelhoText(ctx, value);
        ctx.save();
        ctx.textBaseline = "top";
        ctx.translate(pos.x, pos.y + columnHeight);
        ctx.rotate(-Math.PI / 2);
        fillEspelhoText(ctx, value, 0, 0);
        ctx.restore();
      } else if (isEmissorRubrica) {
        drawEmissorRubrica(ctx, value, pos.x, pos.y, SIGNATURE_INK);
      } else if (isWrapping) {
        ctx.textBaseline = "top";
        const maxWidthPx = field === "nomeEmissor" ? 210 : 300;
        const lineHeight = fontSize * 1.15;
        wrapCnhText(ctx, value, maxWidthPx).forEach((line, i) => {
          if (isCenter) ctx.fillText(line, pos.x, pos.y + i * lineHeight);
          else fillCnhText(ctx, line, pos.x, pos.y + i * lineHeight, strokeWidth);
        });
      } else if (isSignature) {
        const maxWidth = CNH_SIGNATURE_MAX_WIDTH[field] ?? 205;
        const fitted = fitCnhSignatureSize(ctx, value, fontFamily, maxWidth);
        ctx.font = `normal 700 ${fitted}px ${fontFamily}`;
        const metrics = ctx.measureText(value);
        const ascent = metrics.actualBoundingBoxAscent || fitted * 0.7;
        const leading = fitted * 0.12;
        drawHandSignature(ctx, value, pos.x, pos.y + ascent + leading, fontFamily, fitted);
      } else if (isCenter) {
        ctx.textBaseline = "top";
        ctx.fillText(value, pos.x, pos.y);
      } else {
        ctx.textBaseline = "top";
        fillCnhText(ctx, value, pos.x, pos.y, strokeWidth);
      }
      ctx.restore();
    });

    return canvas;
  };

  // Mesma lógica de renderDocumentoCanvas, mas pro molde de RG: resolução
  // nativa do molde (487x672), campos e caixa de foto próprios.
  const renderRgDocumentoCanvas = async () => {
    await document.fonts.load('400 22px "Bimbo"');
    const CANVAS_W = 487;
    const CANVAS_H = 672;
    const RENDER_SCALE = 2;

    // Molde do RG é baixa resolução nativa (487x672) — desenhar o texto já
    // num canvas 2x deixa ele nítido enquanto o fundo (ampliado pelo canvas)
    // fica borrado, destoando de perto do resto do documento (mesmo ajuste
    // feito em didit-kyc-test/public/cnh-generator.js e
    // src/services/documentGenerator.js). Por isso desenha-se tudo — fundo,
    // foto e texto — na resolução nativa do molde e só depois amplia-se o
    // composto inteiro de uma vez.
    const draft = document.createElement("canvas");
    draft.width = CANVAS_W;
    draft.height = CANVAS_H;
    const ctx = draft.getContext("2d");

    const bg = await loadImage(getRgMoldeUrl(rgMoldeArquivo));
    ctx.drawImage(bg, 0, 0, CANVAS_W, CANVAS_H);

    if (image) {
      try {
        const photo = await loadImage(image);
        // Mantido em sincronia com a caixa da prévia em tela (ver comentário lá).
        const box = { left: 58, top: 134, width: 128, height: 170 };
        const centerX = box.left + box.width / 2;
        const centerY = box.top + box.height / 2;

        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.translate(rgImgPos.x, rgImgPos.y);
        ctx.scale(rgImgPos.scale, rgImgPos.scale);
        ctx.rotate((rgImgPos.rotate * Math.PI) / 180);

        ctx.beginPath();
        ctx.rect(-box.width / 2, -box.height / 2, box.width, box.height);
        ctx.clip();
        ctx.filter = PHOTO_BLUR;
        ctx.globalAlpha = PHOTO_OPACITY;

        const boxRatio = box.width / box.height;
        const imgRatio = photo.width / photo.height;
        let drawW, drawH;
        if (imgRatio > boxRatio) {
          drawH = box.height;
          drawW = drawH * imgRatio;
        } else {
          drawW = box.width;
          drawH = drawW / imgRatio;
        }
        ctx.drawImage(photo, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      } catch (error) {
        console.warn("Não foi possível desenhar a foto no RG:", error);
      }
    }

    const FONT_STACKS = {
      texto: '"Segoe UI RG", "Segoe UI", Tahoma, Geneva, sans-serif',
      assinatura: '"Bimbo"',
    };

    Object.keys(rgTextPositions).forEach((field) => {
      const pos = rgTextPositions[field];
      const value = String(rgFormData[field] ?? "");
      if (!pos || !value) return;

      const isSignature = field === "assinaturaIdentificado";
      const isWrapping = field === "filiacao" || field === "nome";

      const fontSize =
        RG_FIELD_FONT_SIZES[field] ?? (RG_COMPACT_FIELDS.has(field) ? 8 : 11);
      const fontWeight = isSignature ? 400 : 700;
      const fontFamily = isSignature
        ? FONT_STACKS.assinatura
        : FONT_STACKS.texto;

      ctx.save();
      {
        const isWorn = WORN_FIELDS.has(field);
        ctx.globalCompositeOperation = "multiply";
        ctx.filter = isWorn ? WORN_BLUR : INK_BLUR;
        ctx.globalAlpha = isWorn ? WORN_OPACITY : 1;
      }
      // Mesmo tom usado na prévia HTML (.texto-rg em fonts.css) e nos
      // geradores de didit-kyc-test: cinza-oliva envelhecido em vez de preto
      // puro, pra bater com a tinta impressa de referência do molde.
      ctx.fillStyle = isSignature ? INK_COLOR : "#33382a";
      ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
      ctx.textAlign = "left";

      if (isWrapping) {
        ctx.textBaseline = "top";
        const maxWidthPx = RG_WRAP_MAX_PX[field] ?? 250;
        const lineHeight = fontSize * 1.2;
        wrapText(ctx, value, maxWidthPx).forEach((line, i) => {
          ctx.fillText(line, pos.x, pos.y + i * lineHeight);
        });
      } else if (isSignature) {
        const signed = formatRgAssinatura(value);
        const maxSize = 22;
        let fitted = maxSize;
        while (fitted > CNH_SIGNATURE_MIN_FONT) {
          ctx.font = `normal 400 ${fitted}px ${fontFamily}`;
          if (ctx.measureText(signed).width <= 200) break;
          fitted -= 0.25;
        }
        ctx.font = `normal 400 ${fitted}px ${fontFamily}`;
        const metrics = ctx.measureText(signed);
        const ascent = metrics.actualBoundingBoxAscent || fitted * 0.7;
        const leading = fontSize * 0.12;
        ctx.textBaseline = "alphabetic";
        ctx.fillText(signed, pos.x, pos.y + ascent + leading);
      } else {
        ctx.textBaseline = "top";
        ctx.fillText(value, pos.x, pos.y);
      }
      ctx.restore();
    });

    const canvas = document.createElement("canvas");
    canvas.width = CANVAS_W * RENDER_SCALE;
    canvas.height = CANVAS_H * RENDER_SCALE;
    canvas.getContext("2d").drawImage(draft, 0, 0, canvas.width, canvas.height);

    return canvas;
  };

  const handleSaveDocumento = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      await document.fonts.ready;

      if (documentType === "rg") {
        const fullCanvas = await renderRgDocumentoCanvas();
        const frente = cropCanvasHalf(fullCanvas, "top", RG_SPLIT_RATIO);
        const verso = cropCanvasHalf(fullCanvas, "bottom", RG_SPLIT_RATIO);

        const response = await fetch("/save-documento", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nome: rgFormData.nome, frente, verso }),
        });
        const result = await response.json();

        if (!result.success)
          throw new Error(result.error || "Falha ao salvar documento");
        alert(`Documento salvo em ${result.folder}`);
        return;
      }

      const fullCanvas = await renderDocumentoCanvas();

      const frente = cropCanvasHalf(fullCanvas, "top");
      const verso = cropCanvasHalf(fullCanvas, "bottom");

      const response = await fetch("/save-documento", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome: formData.nome, frente, verso }),
      });
      const result = await response.json();

      if (!result.success)
        throw new Error(result.error || "Falha ao salvar documento");
      alert(`Documento salvo em ${result.folder}`);
    } catch (error) {
      console.error("Erro ao salvar documento:", error);
      alert("Erro ao salvar o documento. Veja o console para detalhes.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 p-4 font-sans text-zinc-100 md:p-8">
      <div className="mx-auto grid w-full max-w-7xl grid-cols-1 gap-8 lg:grid-cols-12">
        <div className="h-fit max-h-[90vh] space-y-6 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl lg:col-span-4 print:hidden">
          <div className="flex flex-col gap-3">
            <h1 className="text-lg font-bold tracking-tight">
              Consulta de Documento
            </h1>

            <div className="flex flex-col gap-2">
              <div className="relative flex items-center">
                <input
                  type="text"
                  placeholder="Digite o CPF..."
                  maxLength={14}
                  className="w-full rounded-lg border border-zinc-800 bg-black p-3 pr-12 text-sm outline-none transition-all focus:border-blue-500"
                  value={cpfInput}
                  onChange={(e) => setCpfInput(formatCpf(e.target.value))}
                />
                <button
                  onClick={fetchCnhData}
                  disabled={isLoading}
                  className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-md bg-blue-600 text-white transition-all hover:bg-blue-500 disabled:opacity-50"
                >
                  {isLoading ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Search size={16} />
                  )}
                </button>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-black px-3 py-2">
                <span className="text-[10px] font-bold uppercase text-zinc-500">
                  Molde (UF)
                </span>
                <select
                  value={documentType === "rg" ? rgMoldeArquivo : moldeArquivo}
                  onChange={(e) =>
                    documentType === "rg"
                      ? setRgMoldeArquivo(e.target.value)
                      : setMoldeArquivo(e.target.value)
                  }
                  className="rounded bg-transparent text-xs font-bold text-blue-400 outline-none"
                >
                  {(documentType === "rg" ? RG_MOLDES_LIST : MOLDES_LIST).map((uf) => (
                    <option key={uf} value={uf} className="bg-black text-white">
                      {uf}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-black p-1">
                <button
                  type="button"
                  onClick={() => setDocumentType("cnh")}
                  className={`flex-1 rounded px-2 py-1.5 text-xs font-bold uppercase transition-all ${documentType === "cnh" ? "bg-blue-600 text-white" : "text-zinc-500 hover:text-zinc-300"}`}
                >
                  CNH
                </button>
                <button
                  type="button"
                  onClick={() => setDocumentType("rg")}
                  className={`flex-1 rounded px-2 py-1.5 text-xs font-bold uppercase transition-all ${documentType === "rg" ? "bg-blue-600 text-white" : "text-zinc-500 hover:text-zinc-300"}`}
                >
                  RG
                </button>
              </div>
            </div>

            <div className="flex w-full items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-zinc-800 px-3 py-2 text-xs font-bold uppercase text-white transition-all hover:bg-zinc-700"
              >
                <Upload size={14} /> Foto
              </button>
              <button
                type="button"
                onClick={savePositions}
                disabled={isSavingConfig}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold uppercase text-white transition-all hover:bg-emerald-500 disabled:opacity-50"
              >
                <Save size={14} /> {isSavingConfig ? "Salvando..." : "Salvar Config Estado"}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                onChange={handleImageUpload}
                className="hidden"
                accept="image/*"
              />
            </div>
          </div>

          {image &&
            (() => {
              const activeImgPos = documentType === "rg" ? rgImgPos : imgPos;
              return (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-zinc-800 bg-black p-3">
                  <div className="flex flex-col gap-2">
                    <label className="text-[10px] font-bold uppercase text-zinc-500">
                      Zoom
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => changeImageScale(-0.1)}
                        className="rounded bg-zinc-800 p-1.5 hover:bg-zinc-700"
                      >
                        <ZoomOut size={14} />
                      </button>
                      <span className="min-w-10 text-center text-xs">
                        {activeImgPos.scale.toFixed(1)}x
                      </span>
                      <button
                        onClick={() => changeImageScale(0.1)}
                        className="rounded bg-zinc-800 p-1.5 hover:bg-zinc-700"
                      >
                        <ZoomIn size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <label className="text-[10px] font-bold uppercase text-zinc-500">
                      Rotação
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => changeImageRotation(-5)}
                        className="rounded bg-zinc-800 p-1.5 hover:bg-zinc-700"
                      >
                        <RotateCcw size={14} />
                      </button>
                      <span className="min-w-10 text-center text-xs">
                        {activeImgPos.rotate}°
                      </span>
                      <button
                        onClick={() => changeImageRotation(5)}
                        className="rounded bg-zinc-800 p-1.5 hover:bg-zinc-700"
                      >
                        <RotateCcw size={14} className="rotate-180" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

          <div className="grid grid-cols-1 gap-3">
            {documentType === "rg"
              ? Object.keys(rgFormData).map((field) => (
                  <div key={field} className="space-y-1">
                    <label className="ml-1 text-[10px] font-bold uppercase text-zinc-500">
                      {field}
                    </label>
                    <input
                      type="text"
                      className="w-full rounded border border-zinc-800 bg-black p-2 text-sm outline-none transition-all focus:border-blue-500"
                      value={rgFormData[field]}
                      onChange={(e) => {
                        const value = e.target.value;
                        setRgFormData((prev) => {
                          const updated = { ...prev, [field]: value };
                          if (field === "nome")
                            updated.assinaturaIdentificado = formatRgAssinatura(value);
                          return updated;
                        });
                      }}
                    />
                  </div>
                ))
              : Object.keys(formData).map((field) => (
                  <div key={field} className="space-y-1">
                    <label className="ml-1 text-[10px] font-bold uppercase text-zinc-500">
                      {field}
                    </label>
                    <input
                      type="text"
                      className="w-full rounded border border-zinc-800 bg-black p-2 text-sm outline-none transition-all focus:border-blue-500"
                      value={formData[field]}
                      onChange={(e) => {
                        const value = e.target.value;
                        setFormData((prev) => {
                          const updated = { ...prev, [field]: value };
                          if (field === "nome")
                            updated.assinaturaPortador = formatAssinatura(value);
                          return updated;
                        });
                      }}
                    />
                  </div>
                ))}
          </div>

          <button
            type="button"
            onClick={handleSaveDocumento}
            disabled={isSaving}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-bold uppercase tracking-wider shadow-lg transition-all hover:bg-blue-500 disabled:opacity-50"
          >
            {isSaving ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <Download size={18} />
            )}
            {isSaving ? "Salvando..." : "Salvar documento"}
          </button>
        </div>

        <div className="flex items-start justify-center overflow-auto py-4 lg:col-span-8 print:col-span-12 print:overflow-visible print:p-0">
          {documentType === "rg" ? (
            <div
              id="rg-canvas"
              className="relative shrink-0 overflow-hidden shadow-2xl print:shadow-none"
              style={{
                width: "487px",
                height: "672px",
                backgroundImage: `url("${getRgMoldeUrl(rgMoldeArquivo)}")`,
                backgroundSize: "100% 100%",
                backgroundPosition: "center",
                backgroundRepeat: "no-repeat",
                color: "black",
              }}
            >
              <div
                className="group absolute cursor-move"
                style={{
                  // Calibrado medindo o quadro de foto real (área clara/pálida) nos
                  // moldes AC/BA/PR/SC/GO em public/rgmoldes/ — o valor antigo
                  // (50,118,128,180) estava um pouco maior e deslocado pra
                  // cima/esquerda, invadindo a borda verde e o cabeçalho.
                  top: "134px",
                  left: "58px",
                  width: "128px",
                  height: "170px",
                  transform: `translate(${rgImgPos.x}px, ${rgImgPos.y}px) scale(${rgImgPos.scale}) rotate(${rgImgPos.rotate}deg)`,
                  transformOrigin: "center",
                }}
                onMouseDown={(event) => handleDrag(event, "img")}
              >
                {image ? (
                  <img
                    src={image}
                    className="h-full w-full rounded-sm border border-zinc-300 object-cover"
                    style={{ filter: PHOTO_BLUR, opacity: PHOTO_OPACITY }}
                    alt="Usuário"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center border-2 border-dashed border-zinc-400 bg-zinc-200/50 p-2 text-center text-[10px] text-zinc-500">
                    Foto não carregada
                  </div>
                )}
              </div>

              <div className="pointer-events-none absolute inset-0 font-sans">
                {Object.keys(rgTextPositions).map((field) => {
                  const isSignature = field === "assinaturaIdentificado";
                  const isWrapping = field === "filiacao" || field === "nome";
                  const fontClass = isSignature
                    ? "texto-assinatura-rg"
                    : "texto-rg";

                  return (
                    <div
                      key={`${field}-${bimboReady}`}
                      onMouseDown={(event) => {
                        event.stopPropagation();
                        handleDrag(event, "text", field);
                      }}
                      className={`${fontClass} group pointer-events-auto absolute cursor-move ${isWrapping ? "whitespace-normal break-words" : "whitespace-nowrap"}`}
                      style={{
                        left: `${rgTextPositions[field].x}px`,
                        top: `${rgTextPositions[field].y}px`,
                        width: isWrapping
                          ? `${RG_WRAP_MAX_PX[field] ?? 250}px`
                          : undefined,
                        fontSize: isSignature
                          ? `${overlayRgSignatureFontPx(rgFormData[field])}px`
                          : `${RG_FIELD_FONT_SIZES[field] ?? (RG_COMPACT_FIELDS.has(field) ? 8 : 11)}px`,
                        fontFamily: isSignature ? '"Bimbo", "Bimbo Trial"' : undefined,
                        fontStyle: "normal",
                        fontWeight: isSignature ? 400 : 700,
                        color: INK_COLOR,
                        ...getInkStyle(field),
                      }}
                    >
                      {isSignature ? formatRgAssinatura(rgFormData[field]) : rgFormData[field]}
                      <div className="absolute -top-6 left-0 hidden rounded bg-blue-600 px-1 text-[8px] text-white group-hover:block print:hidden">
                        {field}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              id="cnh-canvas"
              className="relative shrink-0 overflow-hidden shadow-2xl print:shadow-none"
              style={{
                width: "700px",
                height: "980px",
                backgroundImage: `url("${getMoldeUrl(moldeArquivo)}")`,
                backgroundSize: "100% 100%",
                backgroundPosition: "center",
                backgroundRepeat: "no-repeat",
                color: "black",
              }}
            >
              <div
                className="group absolute cursor-move"
                style={{
                  top: `${PHOTO_BOX.top}px`,
                  left: `${PHOTO_BOX.left}px`,
                  width: `${PHOTO_BOX.width}px`,
                  height: `${PHOTO_BOX.height}px`,
                  transform: `translate(${imgPos.x}px, ${imgPos.y}px) scale(${imgPos.scale}) rotate(${imgPos.rotate}deg)`,
                  transformOrigin: "center",
                }}
                onMouseDown={(event) => handleDrag(event, "img")}
              >
                {image ? (
                  <img
                    src={image}
                    className="h-full w-full rounded-sm border border-zinc-300 object-cover"
                    style={{ filter: PHOTO_BLUR, opacity: PHOTO_OPACITY }}
                    alt="Usuário"
                    draggable={false}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center border-2 border-dashed border-zinc-400 bg-transparent p-4 text-center text-xs text-zinc-500">
                    Foto não carregada
                  </div>
                )}
              </div>

              <div className="pointer-events-none absolute inset-0 font-sans">
                {Object.keys(textPositions).map((field) => {
                  const isVertical =
                    field === "numeroEspelho" ||
                    field === "numeroEspelhosegundo";
                  const isRed = CNH_RED_FIELDS.has(field);
                  const isSignature = CNH_SIGNATURE_FIELDS.has(field);
                  const isEmissorRubrica = field === "assinaturaEmissor";
                  const isWrapping = CNH_WRAP_FIELDS.has(field);
                  const isCenter = CNH_CENTER_FIELDS.has(field);
                  const isEmissorText = field === "nomeEmissor" || field === "cargoEmissor";
                  if (!isEmissorRubrica && !String(formData[field] ?? "").trim()) return null;
                  const rubrica = isEmissorRubrica
                    ? emissorRubricaSvg(formData[field] || moldeArquivo)
                    : null;
                  const fontClass = isSignature
                      ? "texto-assinatura"
                      : isEmissorRubrica
                        ? ""
                        : isEmissorText
                          ? "texto-emissor"
                      : isVertical
                        ? "texto-espelho"
                        : "texto";
                  const fontPx = isSignature
                    ? overlaySignatureFontPx(formData[field], field)
                    : (CNH_FIELD_FONT_SIZES[field] || 14);

                  return (
                    <div
                      key={field}
                      onMouseDown={(event) => {
                        event.stopPropagation();
                        handleDrag(event, "text", field);
                      }}
                      className={`${fontClass} group pointer-events-auto absolute cursor-move ${isWrapping ? "whitespace-normal break-words" : "whitespace-nowrap"} ${isRed ? "text-red-600" : ""}`}
                      style={{
                        left: `${textPositions[field].x}px`,
                        top: `${textPositions[field].y}px`,
                        width: isWrapping || isCenter ? "210px" : undefined,
                        marginLeft: isCenter ? "-105px" : undefined,
                        textAlign: isCenter ? "center" : undefined,
                        fontSize: `${fontPx}px`,
                        fontWeight: isSignature || CNH_BOLD_FIELDS.has(field) ? 700 : 400,
                        fontStyle: "normal",
                        letterSpacing: isVertical ? "0.6px" : undefined,
                        writingMode: isVertical
                          ? "vertical-lr"
                          : "horizontal-tb",
                        transform: isSignature
                          ? `rotate(${signatureHandFeel(formData[field]).rotateDeg}deg) scale(${signatureHandFeel(formData[field]).scaleX}, ${signatureHandFeel(formData[field]).scaleY})`
                          : isVertical
                            ? "rotate(180deg)"
                            : "none",
                        transformOrigin: isSignature ? "left bottom" : undefined,
                        color: isSignature || isEmissorRubrica
                          ? SIGNATURE_INK
                          : isVertical
                            ? ESPELHO_INK
                            : isRed
                            ? "rgba(220, 38, 38, 0.92)"
                            : INK_COLOR,
                        ...getInkStyle(field),
                      }}
                    >
                      {isEmissorRubrica ? (
                        <svg width="130" height="44" overflow="visible">
                          <g transform={`rotate(${rubrica.rotateDeg} 16 18)`}>
                            <path
                              d={rubrica.d}
                              fill="none"
                              stroke={SIGNATURE_INK}
                              strokeWidth={rubrica.lineWidth}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </g>
                        </svg>
                      ) : isSignature ? formatAssinatura(formData[field]) : formData[field]}
                      <div className="absolute -top-6 left-0 hidden rounded bg-blue-600 px-1 text-[8px] text-white group-hover:block print:hidden">
                        {field}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default CNHGenerator;
