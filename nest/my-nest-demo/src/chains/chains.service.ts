import { Injectable } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';
import {
  RunnableBranch,
  RunnableLambda,
  RunnablePassthrough,
  RunnableSequence,
} from '@langchain/core/runnables';
import { config } from '../config';

const supportCategories = ['技术问题', '退款问题', '投诉问题'] as const;

type SupportCategory = (typeof supportCategories)[number];

type SupportInput = {
  question: string;
  category: SupportCategory;
};

/**
 * 分类模型有时会多输出标点、换行或解释。
 * 路由前先收成三个固定标签之一，对不上时归到技术问题。
 */
function normalizeSupportCategory(raw: string): SupportCategory {
  const text = raw.replace(/\s/g, '');
  return supportCategories.find((item) => text.includes(item)) ?? '技术问题';
}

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

  /**
   * 客服路由链。
   * 第一步只做分类；第二步按分类结果进入对应处理模块，其他模块不会执行。
   * @param question 用户问题
   */
  async root(question: string) {
    const classifyPrompt = ChatPromptTemplate.fromMessages([
      [
        'system',
        '你是客服分类助手。只输出以下三个标签之一：技术问题、退款问题、投诉问题。不要输出其他内容。',
      ],
      ['user', '{question}'],
    ]);
    // 分类链最后经过 normalize，保证 category 一定是三个标签之一。
    const classifyChain = classifyPrompt
      .pipe(this.chatOllama)
      .pipe(new StringOutputParser())
      .pipe(
        RunnableLambda.from((text: string) => normalizeSupportCategory(text)),
      );

    // 三个处理模块各自有独立人设，输入都是用户原问题。
    const technicalHandler = this.createSupportHandler(
      '你是技术支持助手。根据用户问题说明可能原因，并给出可执行的排查步骤。只输出回答，不要复述分类。',
    );
    const refundHandler = this.createSupportHandler(
      '你是退款处理助手。根据用户问题说明需要提供的订单信息和退款流程。不要承诺退款已经成功。只输出回答，不要复述分类。',
    );
    const complaintHandler = this.createSupportHandler(
      '你是投诉处理助手。先向用户道歉，再说明受理方式和预计处理时间。只输出回答，不要复述分类。',
    );

    // RunnableBranch 按顺序判断条件，命中后只跑对应模块。
    // 投诉问题放在默认分支：前两个条件都不成立时才会进入。
    const router = RunnableBranch.from([
      [
        (input: SupportInput) => input.category === '技术问题',
        technicalHandler,
      ],
      [
        (input: SupportInput) => input.category === '退款问题',
        refundHandler,
      ],
      complaintHandler,
    ]);

    const chain = RunnableSequence.from([
      // 保留 question，把分类结果记为 category。
      RunnablePassthrough.assign({
        category: classifyChain,
      }),
      // 按 category 选择处理模块，回答记为 answer。
      RunnablePassthrough.assign({
        answer: router,
      }),
      (input: SupportInput & { answer: string }) => ({
        question: input.question,
        category: input.category,
        answer: input.answer.trim(),
      }),
    ]);

    return chain.invoke({ question });
  }

  /** 每个客服处理模块都是一条独立的提示词链，只回答传入的用户问题。 */
  private createSupportHandler(systemPrompt: string) {
    const prompt = ChatPromptTemplate.fromMessages([
      ['system', systemPrompt],
      ['user', '用户问题：{question}'],
    ]);
    return prompt.pipe(this.chatOllama).pipe(new StringOutputParser());
  }
}
