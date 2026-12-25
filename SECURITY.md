# Segurança

## Como relatar uma falha

Não abra issue pública para falha de segurança. Use o relato privado de
vulnerabilidade deste repositório no GitHub (aba Security › Report a
vulnerability) ou fale direto com o suporte do facin.

Conte o que achou, como reproduzir e o que alguém de fora ganha com isso.

## O que este app guarda

O facin manicure roda num Worker da Cloudflare com um banco D1. Cada
manicure é um `tenant_id`; o painel só abre com o token assinado com o
segredo da própria manicure. Guarda nome e telefone das clientes, os
horários, pacotes e o caixa de cada manicure. O plano pago é vendido no
thelinkpays; este app não recebe dados de cartão.

O que já é exigido (login, limites, isolamento entre manicures, Pix por
manicure) está na seção "Segurança" do README.

## Escopo

Dentro: tudo que vaza credencial, lê ou altera dado de outra manicure ou de
outra cliente, ou fura os limites de tentativas.

Fora: o que exige já controlar a conta da Cloudflare ou o computador da dona.
