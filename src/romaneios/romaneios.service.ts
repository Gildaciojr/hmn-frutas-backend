import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '@prisma/client';
import PdfPrinter from 'pdfmake';

import type { TDocumentDefinitions } from 'pdfmake/interfaces';

import { PrismaService } from '../prisma/prisma.service';

import {
  buildCompraRomaneioTemplate,
  type CompraRomaneioData,
} from './templates/compra-romaneio.template';

import { buildVendaRomaneioTemplate } from './templates/venda-romaneio.template';

const PdfPrinterClass = PdfPrinter as unknown as {
  new (fonts: Record<string, unknown>): {
    createPdfKitDocument: (
      docDefinition: TDocumentDefinitions,
    ) => NodeJS.ReadableStream & {
      end(): void;
    };
  };
};

export function historicoDaContraparte<T extends { acordo: { contraparteId: string } }>(historico: T[], contraparteId: string | null): T[] {
  return historico.filter(link => link.acordo.contraparteId === contraparteId);
}
const incluirAcordo = {
  acordosHistoricos: { include: { acordo: { include: { titulo: true, _count: { select: { titulos: true } } } } }, orderBy: { acordo: { createdAt: 'desc' } } },
  substituidaPorAcordo: {
    include: { titulo: true, _count: { select: { titulos: true } } },
  },
} satisfies Prisma.TransacaoInclude;

@Injectable()
export class RomaneiosService {
  constructor(private readonly prisma: PrismaService) {}

  ////////////////////////////////////////////////////////////
  // PDF VENDA
  ////////////////////////////////////////////////////////////

  async gerarPdfVenda(vendaId: string): Promise<Buffer> {
    ////////////////////////////////////////////////////////
    // VENDA
    ////////////////////////////////////////////////////////

    const venda = await this.prisma.venda.findUnique({
      where: {
        id: vendaId,
      },

      include: {
        ////////////////////////////////////////////////////
        // CLIENTE
        ////////////////////////////////////////////////////

        cliente: true,

        ////////////////////////////////////////////////////
        // FINANCEIRO
        ////////////////////////////////////////////////////

        transacoes: { include: incluirAcordo },

        ////////////////////////////////////////////////////
        // ORIGEM: somente a data, nunca custo ou margem
        ////////////////////////////////////////////////////

        compraOrigem: {
          select: {
            dataCompra: true,
          },
        },
      },
    });

    if (!venda) {
      throw new NotFoundException('Venda não encontrada');
    }

    if (!venda.clienteId || !venda.cliente) {
      throw new BadRequestException(
        'Vincule um cliente à venda antes de gerar o romaneio',
      );
    }

    ////////////////////////////////////////////////////////
    // FONTS
    ////////////////////////////////////////////////////////

    const fonts = {
      Roboto: {
        normal: 'Helvetica',

        bold: 'Helvetica-Bold',

        italics: 'Helvetica-Oblique',

        bolditalics: 'Helvetica-BoldOblique',
      },
    };

    ////////////////////////////////////////////////////////
    // PRINTER
    ////////////////////////////////////////////////////////

    const printer = new PdfPrinterClass(fonts);

    ////////////////////////////////////////////////////////
    // TEMPLATE
    ////////////////////////////////////////////////////////

    let docDefinition: TDocumentDefinitions;

    try {
      //////////////////////////////////////////////////////
      // TEMPLATE
      //////////////////////////////////////////////////////

      docDefinition = buildVendaRomaneioTemplate({
        empresa: {
          nome: 'HMN FRUTAS',

          telefone:
            'Hugo: (11) 96900-5002 | Miron: (62) 99909-8205 | Netinho: (62) 99962-5436',

          endereco:
            'Rua Henrique Tito, 459 - St. Centro - CEP 76335-000 - Uruana/GO',

          email: 'hmnfrutas@gmail.com',

          responsaveis: 'Hugo • Miron • Netinho',
        },

        venda: {
          ...venda,
          transacoes: venda.transacoes.map(t => ({ ...t, acordosHistoricos: historicoDaContraparte(t.acordosHistoricos, venda.clienteId) })),
          cliente: venda.cliente,
        },
      });

      //////////////////////////////////////////////////////
      // DEBUG TEMPLATE OK
      //////////////////////////////////////////////////////

      console.log('PDF TEMPLATE OK');
    } catch (error: unknown) {
      //////////////////////////////////////////////////////
      // DEBUG TEMPLATE ERROR
      //////////////////////////////////////////////////////

      console.error('ERRO TEMPLATE PDF:', error);

      //////////////////////////////////////////////////////
      // DEBUG VENDA
      //////////////////////////////////////////////////////

      console.log('VENDA PDF:', venda);

      //////////////////////////////////////////////////////
      // THROW
      //////////////////////////////////////////////////////

      throw error;
    }

    ////////////////////////////////////////////////////////
    // MARCA PDF GERADO
    ////////////////////////////////////////////////////////

    // Só a primeira emissão grava o marcador, de forma atômica (updateMany condicionado a pdfGeradoEm nulo):
    // emissões concorrentes não avançam a revisão duas vezes e reemitir não invalida edições abertas.
    await this.prisma.venda.updateMany({
      where: { id: venda.id, pdfGeradoEm: null },
      data: { pdfGeradoEm: new Date() },
    });

    ////////////////////////////////////////////////////////
    // PDF DOC
    ////////////////////////////////////////////////////////

    const pdfDoc = printer.createPdfKitDocument(docDefinition);

    ////////////////////////////////////////////////////////
    // BUFFER
    ////////////////////////////////////////////////////////

    const chunks: Buffer[] = [];

    return new Promise<Buffer>((resolve, reject) => {
      pdfDoc.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });

      pdfDoc.on('end', () => {
        resolve(Buffer.concat(chunks));
      });

      pdfDoc.on('error', reject);

      pdfDoc.end();
    });
  }

  ////////////////////////////////////////////////////////////
  // PDF COMPRA
  ////////////////////////////////////////////////////////////

  async gerarPdfCompra(compraId: string): Promise<Buffer> {
    ////////////////////////////////////////////////////////
    // COMPRA
    ////////////////////////////////////////////////////////

    const compra = await this.prisma.compra.findUnique({
      where: {
        id: compraId,
      },

      include: {
        ////////////////////////////////////////////////////
        // CLIENTE
        ////////////////////////////////////////////////////

        cliente: true,

        ////////////////////////////////////////////////////
        // FINANCEIRO
        ////////////////////////////////////////////////////

        transacoes: { include: incluirAcordo },

        ////////////////////////////////////////////////////
        // FAZENDA
        ////////////////////////////////////////////////////

        fazendaFornecedor: {
          select: {
            nome: true,
          },
        },
      },
    });

    if (!compra) {
      throw new NotFoundException('Compra não encontrada');
    }

    ////////////////////////////////////////////////////////
    // TEMPLATE
    ////////////////////////////////////////////////////////

    const compraRomaneioData: CompraRomaneioData = {
      empresa: {
        nome: 'HMN FRUTAS',

        telefone:
          'Hugo: (11) 96900-5002 | Miron: (62) 99909-8205 | Netinho: (62) 99962-5436',

        endereco:
          'Rua Henrique Tito, 459 - St. Centro - CEP 76335-000 - Uruana/GO',

        email: 'hmnfrutas@gmail.com',

        responsaveis: 'Hugo • Miron • Netinho',
      },

      compra: {
        id: compra.id,

        numeroFolha: compra.numeroFolha,

        createdAt: compra.createdAt,

        dataCompra: compra.dataCompra,

        safra: compra.safra,

        controleInterno: compra.controleInterno,

        fornecedor: {
          nome: compra.clienteNomeSnapshot,

          telefone: compra.clienteTelefoneSnapshot,

          documento: compra.clienteDocumentoSnapshot,

          endereco: compra.clienteEnderecoSnapshot,
        },

        cliente: compra.cliente
          ? {
              id: compra.cliente.id,

              nome: compra.cliente.nome,

              telefone: compra.cliente.telefone,

              documento: compra.cliente.cpf ?? compra.cliente.cnpj,

              endereco: compra.cliente.endereco,

              cidade: compra.cliente.cidade,

              estado: compra.cliente.estado,
            }
          : null,

        qualidadeFruta: compra.qualidadeFruta,

        modeloCaminhao: compra.modeloCaminhao,

        placa: compra.placa,

        cargueiro: compra.cargueiro,

        motoristaNome: compra.motoristaNome,

        motoristaTelefone: compra.motoristaTelefone,

        kgBruto: compra.kgBruto,

        quantidadeFrutas: compra.quantidadeFrutas,

        mediaFruta: compra.mediaFruta,

        tipoDesconto: compra.tipoDesconto,

        descontoPercentualAplicado: compra.descontoPercentualAplicado,

        descontoKgManual: compra.descontoKgManual,

        descontoKgCalculado: compra.descontoKgCalculado,

        kgDescontado: compra.kgDescontado,

        kgLiquido: compra.kgLiquido,

        precoKg: compra.precoKg,

        totalBruto: compra.totalBruto,

        despesas: compra.despesas,

        icmsOutros: compra.icmsOutros,

        valorTotal: compra.valorTotal,
        descontoFinanceiro: compra.descontoFinanceiro,

        transacoes: compra.transacoes.map((transacao) => ({
          id: transacao.id,

          valor: transacao.valor,

          valorPago: transacao.valorPago,

          valorRestante: transacao.valorRestante,

          statusFinanceiro: transacao.statusFinanceiro,

          formaPagamento: transacao.formaPagamento,

          vencimento: transacao.vencimento,

          descricao: transacao.descricao,

          substituidaPorAcordoId: transacao.substituidaPorAcordoId,

          substituidaPorAcordo: transacao.substituidaPorAcordo,
          acordosHistoricos: historicoDaContraparte(transacao.acordosHistoricos, compra.fornecedorId),
        })),

        revisao: compra.revisao,

        icmsNoCalculo: compra.icmsNoCalculo,

        fazendaFornecedor: compra.fazendaFornecedor,

        usuarioResponsavelNome: compra.usuarioResponsavelNome,

        observacoes: compra.observacoes,
      },
    };

    const docDefinition = buildCompraRomaneioTemplate(compraRomaneioData);

    ////////////////////////////////////////////////////////
    // FONTS
    ////////////////////////////////////////////////////////

    const fonts = {
      Roboto: {
        normal: 'Helvetica',

        bold: 'Helvetica-Bold',

        italics: 'Helvetica-Oblique',

        bolditalics: 'Helvetica-BoldOblique',
      },
    };

    ////////////////////////////////////////////////////////
    // PRINTER
    ////////////////////////////////////////////////////////

    const printer = new PdfPrinterClass(fonts);

    ////////////////////////////////////////////////////////
    // PDF DOC
    ////////////////////////////////////////////////////////

    const pdfDoc = printer.createPdfKitDocument(docDefinition);

    ////////////////////////////////////////////////////////
    // BUFFER
    ////////////////////////////////////////////////////////

    const chunks: Buffer[] = [];

    return new Promise<Buffer>((resolve, reject) => {
      pdfDoc.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });

      pdfDoc.on('end', () => {
        resolve(Buffer.concat(chunks));
      });

      pdfDoc.on('error', reject);

      pdfDoc.end();
    });
  }
}

