# Domínio infrAI

O infrAI transforma a intenção de um produto ou uma base de código existente em uma arquitetura de nuvem explicada, estimada e acompanhada por código Terraform validado. A Implantação Assistida permite ao Usuário revisar e autorizar a criação, atualização e destruição da infraestrutura em sua própria conta de nuvem.

## Linguagem

**Usuário**:
Pessoa autenticada que cadastra projetos e solicita recomendações.
_Evitar_: Cliente, conta

**Projeto**:
Produto de software que o Usuário pretende criar ou já possui e para o qual deseja gerar infraestrutura.
_Evitar_: Aplicação, sistema do cliente

**Origem do Projeto**:
Condição inicial do Projeto: uma Ideia sem código ou uma Base de Código Existente.
_Evitar_: Tipo de usuário, modo da IA

**Ideia sem Código**:
Origem em que o Usuário descreve o produto e escolhe a stack para receber uma nova Base de Código.
_Evitar_: Projeto vazio, projeto greenfield

**Base de Código Existente**:
Conjunto de arquivos fornecido pelo Usuário para análise estática e devolução com o Pacote Terraform incorporado.
_Evitar_: Repositório remoto, código legado

**Snapshot da Base**:
Registro imutável da identidade e do resultado da inspeção de uma Base de Código Existente em um momento específico.
_Evitar_: Upload, arquivo temporário

**Instalação GitHub**:
Autorização revogável que limita o acesso do infrAI a uma conta ou organização e aos repositórios explicitamente selecionados.
_Evitar_: Login do GitHub, token pessoal

**Conexão de Repositório**:
Vínculo entre um Projeto e um repositório disponibilizado por uma Instalação GitHub.
_Evitar_: URL do Git, clone

**Perfil de Demanda**:
Registro imutável das características, restrições e expectativas de carga submetidas para análise em um momento específico.
_Evitar_: Formulário, questionário, requisitos do projeto

**Recomendação**:
Resultado versionado da análise de um Perfil de Demanda, contendo justificativas, premissas e uma ou mais Alternativas de Arquitetura.
_Evitar_: Resposta da IA, solução

**Alternativa de Arquitetura**:
Composição comparável de recursos que atende ao Perfil de Demanda segundo um provedor ou estratégia de hospedagem.
_Evitar_: Plano, orçamento

**Item de Infraestrutura**:
Participação configurada de um Serviço de Nuvem em uma Alternativa de Arquitetura, incluindo quantidade e parâmetros de dimensionamento.
_Evitar_: Produto, componente genérico

**Provedor de Nuvem**:
Organização ou plataforma que oferece os Serviços de Nuvem registrados no catálogo.
_Evitar_: Vendor, cloud

**Serviço de Nuvem**:
Oferta catalogada de computação, dados, armazenamento, rede, observabilidade ou hospedagem que pode compor uma alternativa.
_Evitar_: Recurso, produto de nuvem

**Preço de Referência**:
Valor datado, regionalizado e associado a uma unidade de cobrança de um Serviço de Nuvem.
_Evitar_: Preço atual, preço em tempo real

**Estimativa de Custo**:
Total mensal calculado deterministicamente a partir dos itens dimensionados e dos Preços de Referência aplicáveis.
_Evitar_: Fatura, preço garantido, custo da IA

**Premissa**:
Condição considerada verdadeira durante a geração da Recomendação e que limita a validade do resultado.
_Evitar_: Fato, requisito

**Catálogo de Nuvem**:
Conjunto curado de Provedores, Serviços de Nuvem e Preços de Referência utilizado para contextualizar a análise e calcular custos.
_Evitar_: Base da IA, tabela de preços

**Relatório de Recomendação**:
Representação exportável de uma Recomendação já persistida, sem criar uma nova análise.
_Evitar_: Recomendação em PDF

**Scaffold de Aplicação**:
Base de Código inicial gerada a partir de uma combinação compatível de tecnologias escolhidas para uma Ideia sem Código.
_Evitar_: Template pronto para produção, infraestrutura

**Plano de Infraestrutura**:
Descrição estruturada e validada dos componentes de nuvem de uma Alternativa de Arquitetura escolhida e usada como entrada do gerador Terraform.
_Evitar_: Resposta livre da IA, terraform plan

**Pacote Terraform**:
Conjunto versionado de arquivos Terraform gerado a partir de um Plano de Infraestrutura e entregue para revisão do Usuário.
_Evitar_: Deploy, provisionamento, script da IA

**Artefato de Projeto**:
Resultado que reúne o Scaffold de Aplicação ou uma cópia da Base de Código Existente com seu Pacote Terraform, entregue por download ou Proposta de Mudança.
_Evitar_: Ambiente implantado, código aplicado

**Geração de Artefato**:
Tentativa rastreável de transformar um Plano de Infraestrutura e, quando aplicável, um Snapshot da Base em um Artefato de Projeto validado.
_Evitar_: Deploy, execução Terraform

**Proposta de Mudança**:
Entrega de um Artefato de Projeto em uma branch isolada e pull request para revisão antes da incorporação ao repositório.
_Evitar_: Push na branch principal, merge automático

**Análise Estática da Base**:
Inspeção de arquivos, manifests e dependências sem executar o código fornecido pelo Usuário.
_Evitar_: Build, teste do projeto, execução remota

**Implantação Assistida**:
Capacidade separada da geração na qual o Usuário revisa e autoriza a aplicação de um Pacote Terraform validado em um Ambiente de Implantação de sua própria conta de nuvem.
_Evitar_: Geração Terraform, deploy automático

**Conexão AWS**:
Autorização revogável do Usuário que permite ao infrAI operar infraestrutura em sua conta AWS identificada e em uma região escolhida, sem compartilhar chaves permanentes.
_Evitar_: Login AWS, chave do usuário

**Ambiente de Implantação**:
Destino nomeado de um Projeto, vinculado a uma Conexão AWS, com estado e histórico próprios dos recursos gerenciados pelo infrAI.
_Evitar_: Projeto, conta AWS, branch

**Execução de Implantação**:
Tentativa rastreável de planejar e, mediante aprovação explícita, executar mudanças de infraestrutura em um Ambiente de Implantação.
_Evitar_: Geração de Artefato, mensagem do consultor

**Plano de Alterações**:
Previsão das mudanças em recursos reais de um Ambiente de Implantação, submetida à revisão do Usuário antes de sua execução.
_Evitar_: Plano de Infraestrutura, recomendação

**Destruição de Ambiente**:
Operação explicitamente aprovada que remove os recursos gerenciados pelo estado de um Ambiente de Implantação, preservando sua conexão e seu histórico.
_Evitar_: Excluir Projeto, desconectar AWS

**Conexão AWS por SSO**:
Autorização obtida pelo portal IAM Identity Center da organização, com uma conta e um perfil escolhidos entre os acessos já atribuídos ao Usuário. A reconexão renova essa autorização sem alterar o destino dos ambientes.
_Evitar_: Senha AWS no infrAI, criação de conta AWS
