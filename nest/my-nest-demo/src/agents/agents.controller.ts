import { Body, Controller, Post } from '@nestjs/common';
import { AgentsService } from './agents.service';

@Controller('agents')
export class AgentsController {
  constructor(private readonly agentsService: AgentsService) {}

  /**
   * 商品查询和下单 agent。
   * 查库存价格走 check_product，下单走 create_order，查订单状态走 query_order，退款走 apply_refund。
   * 请求体：{ "question": "帮我买 2 台 iPhone 16" }
   * 同一进程内会接上一次对话。下一轮只传新的 question，模型仍能看到之前的消息和工具结果。
   * 响应：question 原问题，toolResult 最后一次工具返回的字符串，answer 最终回答，history 累计消息历史，steps 这一轮的执行过程。
   */
  @Post('root')
  root(@Body() body: { question: string }) {
    return this.agentsService.root(body.question);
  }
}
