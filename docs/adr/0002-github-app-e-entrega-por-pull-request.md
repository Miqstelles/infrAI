---
status: accepted
---

# GitHub App e entrega por pull request

O infrAI usará um GitHub App para acessar somente os repositórios escolhidos pelo usuário, em vez de solicitar personal access tokens ou acesso amplo por OAuth. A análise será fixada em um commit SHA e a entrega ocorrerá em uma branch `infrai/*` com pull request; o sistema nunca fará commit direto nem merge automático na branch principal.

## Consequências

- o banco persiste a instalação, o repositório, o ref e os SHAs, mas nunca installation tokens;
- tokens curtos são emitidos por operação e limitados ao repositório e às permissões necessárias;
- leitura do arquivo do repositório exige `Contents: read`; criação da branch exige `Contents: write`; abertura do pull request exige `Pull requests: write`;
- a geração usa o SHA selecionado como snapshot imutável e acusa conflito se a base mudar antes da entrega;
- eventos de instalação, mudança de acesso e pull request chegam por webhook com assinatura verificada;
- o callback não confia no `installation_id` isoladamente: a instalação é associada ao usuário por OAuth e `state` opaco, expirável, armazenado somente como hash e de uso único;
- ZIP permanece disponível como fallback para repositórios não hospedados no GitHub ou organizações que não autorizem a instalação.
