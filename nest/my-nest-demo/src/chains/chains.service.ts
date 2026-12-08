import { Injectable } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';
import {
  RunnablePassthrough,
  RunnableSequence,
} from '@langchain/core/runnables';
import { config } from '../config';

@Injectable()
export class ChainsService {
  private chatOllama = new ChatOllama({
    model: config.ollama.chatModel,
    baseUrl: config.ollama.host,
    temperature: config.ollama.temperature,
    think: false, // 不进行思考，直接返回回答
    // 第二步要写出整篇润色后的文章，比单句问答需要更多 token
    numPredict: 2048,
  });

  /**
   * 两步文章润色链。
   * 第一步是分析助手，只列出文章问题；第二步是润色助手，按这些问题改写文章。
   * 两步是两次独立调用，第二步看不到第一步的对话，只能看到我们传下去的问题列表。
   * @param article 待分析和润色的原文
   */
  async polishArticle(article: string) {
    // 第一步的人设写死在 system 里：只输出编号问题，不重写、不解释、不寒暄。
    const analyzePrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        '你是一个文章分析助手。只输出问题列表，不要输出其他内容。每个问题单独一行，用 1. 2. 3. 编号。不要重写文章，不要给修改后的句子，不要寒暄。',
      ],
      [
        'user',
        '请分析下面这篇文章在表达、结构和逻辑上的问题：\n{article}',
      ],
    ]);
    // 分析链：填模板 → 发给模型 → 只留下问题列表文本。
    const analyzeChain = analyzePrompt
      .pipe(this.chatOllama)
      .pipe(new StringOutputParser());

    // 第二步同时需要原文和上一步的问题。{article}、{issues} 要和上一步输出的字段同名。
    const polishPrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        '你是一个文章润色助手。你会收到原文和问题列表。请只根据这些问题改进文章的表达、结构和逻辑，保留原意。只输出润色后的全文，不要解释，不要重复问题列表。',
      ],
      [
        'user',
        '原文：\n{article}\n\n问题列表：\n{issues}\n\n请根据问题列表润色原文。',
      ],
    ]);
    const polishChain = polishPrompt
      .pipe(this.chatOllama)
      .pipe(new StringOutputParser());

    // RunnableSequence 按数组顺序执行，上一步的输出就是下一步的输入。
    // assign 会保留已有字段，再追加一个新字段：
    // 1. 原文 article 原样留下，分析链的输出记为 issues
    // 2. 用 article + issues 跑润色链，输出记为 result
    const chain = RunnableSequence.from([
      RunnablePassthrough.assign({
        issues: analyzeChain,
      }),
      RunnablePassthrough.assign({
        result: polishChain,
      }),
    ]);

    // 最终得到 { article, issues, result }。result 是润色后的全文。
    return chain.invoke({ article });
  }

  /**
   * 三步博客生成链。
   * 第一步按关键词写大纲，第二步按大纲写正文，第三步按正文写 SEO 标题。
   * 每一步都是独立调用，后面的步骤只能看到我们显式传下去的字段。
   * @param keyword 博客主题关键词
   */
  async generateBlog(keyword: string) {
    // 第一步只出大纲，不写正文。
    const outlinePrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        '你是一个博客大纲助手。根据关键词只输出博客大纲，不要写正文，不要解释。用 1. 2. 3. 列出章节，必要的小节用缩进。',
      ],
      ['user', '关键词：{keyword}\n请生成一篇博客大纲。'],
    ]);
    const outlineChain = outlinePrompt
      .pipe(this.chatOllama)
      .pipe(new StringOutputParser());

    // 第二步同时需要关键词和大纲，字段名要和上一步输出一致。
    const contentPrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        '你是一个博客写作助手。根据关键词和大纲写出完整博客正文。按大纲的章节展开，保留原意。只输出正文，不要写 SEO 标题，不要解释你是怎么写的。',
      ],
      [
        'user',
        '关键词：{keyword}\n\n大纲：\n{outline}\n\n请根据大纲撰写博客正文。',
      ],
    ]);
    const contentChain = contentPrompt
      .pipe(this.chatOllama)
      .pipe(new StringOutputParser());

    // 第三步要看关键词、大纲和正文，才能写出贴合内容的标题。
    const seoPrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        '你是一个 SEO 标题助手。根据关键词和正文只输出一个 SEO 标题，不要输出其他内容。标题必须包含关键词，适合搜索结果展示，不要加引号。',
      ],
      [
        'user',
        '关键词：{keyword}\n\n大纲：\n{outline}\n\n正文：\n{content}\n\n请生成 SEO 标题。',
      ],
    ]);
    const seoChain = seoPrompt
      .pipe(this.chatOllama)
      .pipe(new StringOutputParser());

    // 顺序执行三步，每步用 assign 把新结果追加到已有字段上：
    // 1. keyword 留下，大纲记为 outline
    // 2. 用 keyword + outline 写正文，记为 content
    // 3. 用 keyword + outline + content 写标题，记为 seoTitle
    // 最后一步不再调用模型，只把标题和正文拼成可发布的 result。
    const chain = RunnableSequence.from([
      RunnablePassthrough.assign({
        outline: outlineChain,
      }),
      RunnablePassthrough.assign({
        content: contentChain,
      }),
      RunnablePassthrough.assign({
        seoTitle: seoChain,
      }),
      (input: {
        keyword: string;
        outline: string;
        content: string;
        seoTitle: string;
      }) => ({
        keyword: input.keyword,
        outline: input.outline,
        content: input.content,
        seoTitle: input.seoTitle.trim(),
        result: `${input.seoTitle.trim()}\n\n${input.content.trim()}`,
      }),
    ]);

    return chain.invoke({ keyword });
  }



  





}
