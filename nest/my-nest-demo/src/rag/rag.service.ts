import { Injectable } from '@nestjs/common';
import { Document } from '@langchain/core/documents';
import { ChatOllama, OllamaEmbeddings } from '@langchain/ollama';
import { MemoryVectorStore } from '@langchain/classic/vectorstores/memory';
import { config } from '../config';

/** 待写入向量库的一条文档 */
type RagDocument = {
  id: string;
  content: string;
  source: string;
};

@Injectable()
export class RagService {

  private chatOllama = new ChatOllama({
    model: config.ollama.chatModel,
    baseUrl: config.ollama.host,
    temperature: config.ollama.temperature,
    think: false, // 不进行思考，直接返回回答
    numPredict: 512, //生成文本的最大 token 数量
  });

  // 向量化模型，把文本转成向量
  private embeddings = new OllamaEmbeddings({
    model: config.ollama.embeModel,
    baseUrl: config.ollama.host,
  });


  // 内存向量库
  private vectorStore:MemoryVectorStore | null = null;
  private docCount = 0;



  /**
   * 把文档加载进内存向量库。
   * 正文会先交给 embeddings 转成向量，再和 id、来源一起保存，供后续相似度检索。
   */
  async loadDocuments(documents: RagDocument[]) {
    if (documents.length === 0) {
      return { loaded: 0, total: this.docCount };
    }

    // 向量库只创建一次，之后的加载都往同一个库里追加
    if (!this.vectorStore) {
      this.vectorStore = new MemoryVectorStore(this.embeddings);
    }

    // pageContent 是被向量化的正文；metadata 会在检索命中后原样返回
    const docs = documents.map(
      (item) =>
        new Document({
          id: item.id,
          pageContent: item.content,
          metadata: { source: item.source },
        }),
    );

    await this.vectorStore.addDocuments(docs);
    this.docCount += docs.length;

    return { loaded: docs.length, total: this.docCount };
  }


  /**
   * 返回内存向量库里当前存着的文档。
   * 向量本身很长，这里只给出维度，正文、id 和来源原样带回。
   */
  getStatus() {
    const documents = (this.vectorStore?.memoryVectors ?? []).map((item) => ({
      id: item.id,
      content: item.content,
      source: item.metadata.source,
      dimensions: item.embedding.length,
    }));

    return {
      ready: this.vectorStore !== null,
      total: this.docCount,
      documents,
    };
  }

  /**
   * 纯向量检索：把 query 转成向量，和库中向量做余弦相似度，返回得分最高的 topK 条。
   * 分数越接近 1 越相似，不走关键词匹配，也不用大模型重排。
   */
  async search(query: string, topK = 3) {
    if (!this.vectorStore) {
      return { query, results: [] };
    }

    const matches = await this.vectorStore.similaritySearchWithScore(
      query,
      topK,
    );

    return {
      query,
      results: matches.map(([doc, score]) => ({
        id: doc.id,
        content: doc.pageContent,
        source: doc.metadata.source,
        score,
      })),
    };
  }

}
