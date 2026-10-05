import 'dotenv/config';
import { gerarRosto } from '../src/services/rostoGenerator.js';

// Uso:
//   npm run gerar-rosto
//   npm run gerar-rosto -- 19/02/1982 F
//   npm run gerar-rosto -- 19/02/1982 F 3
//   npm run gerar-rosto -- 19/02/1982 I
const args = process.argv.slice(2);
const dados = {};
let quantidade = 1;

for (const arg of args) {
  if (/^\d{2}\/\d{2}\/\d{4}$|^\d{4}-\d{2}-\d{2}$/.test(arg)) dados.nascimento = arg;
  else if (/^(f|m|i|feminino|masculino|indefinido|mulher|homem)$/i.test(arg)) dados.sexo = arg;
  else if (/^\d+$/.test(arg) && Number(arg) >= 1) quantidade = Number(arg);
  else {
    console.error(`Argumento não reconhecido: ${arg}\nUso: npm run gerar-rosto -- [DD/MM/AAAA] [F|M|I] [quantidade]`);
    process.exit(1);
  }
}

for (let i = 0; i < quantidade; i++) {
  try {
    const { arquivo, caracteristicas: c } = await gerarRosto(dados);
    console.log(`[${i + 1}/${quantidade}] rostos/${arquivo} — ${c.genero}, ${c.idade} anos, cabelo ${c.cabelo}, pele ${c.pele}`);
  } catch (erro) {
    console.error(`[${i + 1}/${quantidade}] Falha: ${erro.message}`);
    process.exitCode = 1;
  }
}
