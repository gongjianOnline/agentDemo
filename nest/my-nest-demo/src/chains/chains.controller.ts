import { Body, Controller, Post } from '@nestjs/common';
import { ChainsService } from './chains.service';

@Controller('chains')
export class ChainsController {
  constructor(private readonly chainsService: ChainsService) {}

  /**
   * 多步润色。
   * 先让分析助手只输出问题列表，再让润色助手按这些问题改写文章。
   * 请求体：{ "article": "原文" }
   * 响应：article 原文，issues 问题列表，result 润色后的全文。
   */
  @Post('polish')
  polish(@Body() body: { article: string }) {
    return this.chainsService.polishArticle(body.article);
  }

  /**
   * 博客生成助手。
   * 先按关键词生成大纲，再按大纲写正文，最后生成 SEO 标题。
   * 请求体：{ "keyword": "关键词" }
   * 响应：outline 大纲，content 正文，seoTitle 标题，result 标题加正文的最终结果。
   */
  @Post('blog')
  generateBlog(@Body() body: { keyword: string }) {
    return this.chainsService.generateBlog(body.keyword);
  }

  /**
   * 客服路由。
   * 先把用户问题分成技术问题、退款问题、投诉问题，再调用对应处理模块。
   * 请求体：{ "question": "用户问题" }
   * 响应：question 原问题，category 分类结果，answer 问答结果。
   */
  @Post('root')
  root(@Body() body: { question: string }) {
    return this.chainsService.root(body.question);
  }
}
