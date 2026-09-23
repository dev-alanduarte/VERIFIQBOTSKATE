// Config de layout da CNH para o estado RS.
// Seed copiado dos valores padrão de public/config.json (textPositions/imgPos) —
// ainda não calibrado especificamente pro molde de RS. Ajuste e salve pelo
// botão de config do estado no layout.
export default {
  uf: "RS",
  textPositions: {
    nome: { x: 131, y: 144 },
    docIdentidade: { x: 358, y: 190 },
    orgaoEmissor: { x: 529, y: 190 },
    cpf: { x: 356, y: 238 },
    dataNascimento: { x: 537, y: 238 },
    filiacao: { x: 355, y: 292 },
    registro: { x: 174, y: 465 },
    validade: { x: 364, y: 465 },
    habilitacao: { x: 520, y: 463 },
    numeroEspelho: { x: 53, y: 775 },
    numeroEspelhosegundo: { x: 63, y: 297 },
    local: { x: 213, y: 812 },
    dataEmissao: { x: 518, y: 810 },
    assinaturaEmissor: { x: 216, y: 734 },
  },
  imgPos: { x: 10, y: 2, scale: 1, rotate: 0 },
};
