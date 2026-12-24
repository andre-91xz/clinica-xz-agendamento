---
trigger: always_on
description: Usar pnpm, versões estáveis e auditoria de dependências neste projeto.
---

# Gerenciador de pacotes e segurança de dependências

- Use **pnpm** como gerenciador do projeto: `pnpm install` para instalar e `pnpm run <script>` para scripts. Fixe uma versão estável e compatível do pnpm no campo `packageManager` e informe a versão compatível de Node.js.
- Selecione versões estáveis e compatíveis de Node.js, pnpm e dependências; evite alpha, beta, release candidate e `nightly`, salvo solicitação explícita. Verifique compatibilidade e não atualize automaticamente para versões principais incompatíveis.
- Mantenha `pnpm-lock.yaml` versionado; em CI e builds reproduzíveis use `pnpm install --frozen-lockfile`. Não misture npm, Yarn e pnpm nem gere outros lockfiles; não versione `node_modules`.
- Após instalar ou alterar dependências, execute `pnpm audit` e aplique as correções disponíveis com `pnpm audit --fix`, se suportado pela versão do pnpm usada. Se a opção não estiver disponível ou não resolver o problema, atualize as dependências vulneráveis ou use overrides adequados e documentados. Não execute `npm audit fix` neste projeto.
- Revise alterações no manifesto, no lockfile e em overrides; execute a auditoria novamente e os testes e build relevantes. Não ignore nem oculte alertas para apresentar resultado limpo. Informe vulnerabilidades remanescentes, incompatibilidades, indisponibilidade da rede ou falhas de auditoria e testes.
