import { Injectable } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import {
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { tool } from 'langchain';
import { z } from 'zod';
import { config } from '../config';

/**
 * 查询商品库存和价格。
 * name 是模型看到的工具名；description 用来决定什么时候调用它。
 * 输入只有商品名称，输出必须是包含库存和价格的字符串。
 */
const checkProductTool = tool(
  ({ productName }) => {
    const products = [
      { name: 'iPhone 16', category: '手机', stock: 12, price: 5999 },
      { name: 'MacBook Air', category: '笔记本', stock: 5, price: 8999 },
      { name: 'AirPods Pro', category: '耳机', stock: 30, price: 1899 },
      { name: 'iPad Air', category: '平板', stock: 0, price: 4799 },
      { name: '小米手环 9', category: '智能穿戴', stock: 46, price: 249 },
    ];
    // 忽略大小写和首尾空格，用户说「查一下 iPhone」时也能命中「iPhone 16」。
    const keyword = productName.trim().toLowerCase();
    const product = products.find((item) => {
      const name = item.name.toLowerCase();
      return name.includes(keyword) || keyword.includes(name);
    });
    if (!product) {
      return `未找到商品「${productName}」的库存和价格。`;
    }
    return `商品名称：${product.name}，类别：${product.category}，库存：${product.stock}，价格：${product.price}元`;
  },
  {
    name: 'check_product',
    description: '查询商品库存和价格的工具',
    schema: z.object({
      productName: z.string().describe('商品名称'),
    }),
  },
);

/**
 * 创建、查询和退款共用这份内存记录。
 * 新建订单写入「待支付」，退款申请成功后改为「退款中」。
 */
const orders = new Map<string, { status: string }>([
  ['OD1001', { status: '待支付' }],
  ['OD1002', { status: '已发货' }],
  ['OD1003', { status: '已完成' }],
]);

/**
 * 创建订单。
 * 输入商品名称、数量和用户名。价格按商品名称从工具内的虚构数据查出，不由模型传入。
 * 输出一段包含订单号、用户名、商品、数量和价格的创建结果。
 */
const createOrderTool = tool(
  ({ productName, quantity, userName }) => {
    if (!userName.trim()) {
      return '订单创建失败，用户名不能为空。';
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      return `订单创建失败，商品「${productName}」的数量必须是大于 0 的整数。`;
    }
    const products = [
      { name: 'iPhone 16', price: 5999 },
      { name: 'MacBook Air', price: 8999 },
      { name: 'AirPods Pro', price: 1899 },
      { name: 'iPad Air', price: 4799 },
      { name: '小米手环 9', price: 249 },
    ];
    const keyword = productName.trim().toLowerCase();
    const product = products.find((item) => {
      const name = item.name.toLowerCase();
      return name.includes(keyword) || keyword.includes(name);
    });
    if (!product) {
      return `订单创建失败，未找到商品「${productName}」的价格。`;
    }
    const orderId = `OD${Date.now()}`;
    orders.set(orderId, { status: '待支付' });
    return `订单创建成功，订单号：${orderId}，用户名：${userName.trim()}，商品名称：${product.name}，数量：${quantity}，价格：${product.price}元`;
  },
  {
    name: 'create_order',
    description: '创建订单工具',
    schema: z.object({
      productName: z.string().describe('商品名称'),
      quantity: z.number().describe('数量'),
      userName: z.string().describe('用户名'),
    }),
  },
);

/**
 * 查询订单。
 * 输入订单 ID，输出一段包含该订单当前状态的字符串。
 */
const queryOrderTool = tool(
  ({ orderId }) => {
    const order = orders.get(orderId.trim());
    if (!order) {
      return `未找到订单「${orderId}」的当前状态。`;
    }
    return `订单号：${orderId.trim()}，当前状态：${order.status}`;
  },
  {
    name: 'query_order',
    description: '查询订单工具',
    schema: z.object({
      orderId: z.string().describe('订单ID'),
    }),
  },
);

/**
 * 申请退款。
 * 输入订单 ID 和退款原因。订单必须已存在且已经支付，成功后状态改为退款中。
 * 输出一段包含申请结果的字符串。
 */
const applyRefundTool = tool(
  ({ orderId, reason }) => {
    const id = orderId.trim();
    const refundReason = reason.trim();
    if (!refundReason) {
      return `退款申请失败，订单「${id}」的退款原因不能为空。`;
    }
    const order = orders.get(id);
    if (!order) {
      return `退款申请失败，未找到订单「${id}」。`;
    }
    if (order.status === '待支付') {
      return `退款申请失败，订单「${id}」当前状态是待支付，尚未支付，不能申请退款。`;
    }
    if (order.status === '退款中' || order.status === '已退款') {
      return `退款申请失败，订单「${id}」当前状态是${order.status}，不能重复申请。`;
    }
    order.status = '退款中';
    return `退款申请成功，订单号：${id}，退款原因：${refundReason}，当前状态：退款中`;
  },
  {
    name: 'apply_refund',
    description: '申请退款工具',
    schema: z.object({
      orderId: z.string().describe('订单ID'),
      reason: z.string().describe('退款原因'),
    }),
  },
);

const agentTools = [
  checkProductTool,
  createOrderTool,
  queryOrderTool,
  applyRefundTool,
];

/** bindTools 之后按名字取工具。四个工具入参不同，这里收成统一的调用签名。 */
type AgentTool = {
  name: string;
  invoke: (input: Record<string, unknown>) => Promise<unknown>;
};

/** 前端调试用的一步。按执行顺序追加，不参与下一轮模型输入。 */
type AgentStep = {
  round: number;
  type: 'user' | 'model' | 'tool' | 'answer' | 'limit';
  content: string;
  toolName?: string;
  args?: Record<string, unknown>;
  result?: string;
};

/** 单次请求里模型最多来回调用工具的轮数，避免工具结果异常时无限递归。 */
const maxAgentRounds = 8;

const agentSystemPrompt =
  '你是电子产品导购。用户询问库存或价格时必须调用 check_product。用户要下单时必须调用 create_order，并传入商品名称、数量和用户名。用户要查订单状态时必须调用 query_order，并传入订单ID。用户要退款时必须调用 apply_refund，并传入订单ID和退款原因。价格、订单号、订单状态和退款结果以工具返回为准，不要自己编造。多轮对话必须结合之前的消息。用户在后续消息里补全商品、数量、用户名或订单号后，要继续调用对应工具，不要把补全信息当成新的寒暄。';

@Injectable()
export class AgentsService {
  private chatOllama = new ChatOllama({
    model: config.ollama.chatModel,
    baseUrl: config.ollama.host,
    temperature: config.ollama.temperature,
    think: false,
    numPredict: 512,
  });

  /**
   * 跨请求保留的对话。
   * 同一进程里的下一轮会看到之前的用户消息、模型回复和工具结果。
   */
  private history: BaseMessage[] = [new SystemMessage(agentSystemPrompt)];

  /**
   * 带商品查询、创建订单、查询订单和申请退款工具的 agent。
   * 问库存或价格时调用 check_product，下单时调用 create_order，查订单状态时调用 query_order，退款时调用 apply_refund。
   * @param question 用户问题，例如「帮我买 2 台 iPhone 16」
   */
  async root(question: string) {
    const model = this.chatOllama.bindTools(agentTools);
    const tools = new Map<string, (typeof agentTools)[number]>();
    for (const item of agentTools) {
      tools.set(item.name, item);
    }
    // 新的一句接在已有历史上。这一轮和之后的工具递归都能看到之前的对话。
    this.history.push(new HumanMessage(question));
    const steps: AgentStep[] = [
      { round: 0, type: 'user', content: question },
    ];

    /**
     * 处理一轮模型回答。
     * 没有工具调用时，这轮文本就是最终回答。
     * 有工具调用时，先执行工具并把结果写进 history，再递归进入下一轮。
     */
    const handleTurn = async (round: number): Promise<string> => {
      if (round > maxAgentRounds) {
        const content = '已达到最大工具调用轮数，停止继续调用。';
        steps.push({ round, type: 'limit', content });
        return content;
      }

      const aiMessage = await model.invoke(this.history);
      this.history.push(aiMessage);
      const toolCalls = aiMessage.tool_calls ?? [];
      steps.push({
        round,
        type: 'model',
        content: messageText(aiMessage.content) || '模型决定调用工具',
      });

      if (toolCalls.length === 0) {
        const answer = messageText(aiMessage.content);
        steps.push({ round, type: 'answer', content: answer });
        return answer;
      }

      for (const call of toolCalls) {
        const selected = tools.get(call.name);
        let result: string;
        if (!selected) {
          result = `未找到工具 ${call.name}`;
        } else {
          try {
            const output = await (selected as AgentTool).invoke(
              call.args ?? {},
            );
            result = messageText(output);
          } catch (error) {
            result =
              error instanceof Error ? error.message : '工具执行失败';
          }
        }
        this.history.push(
          new ToolMessage({
            content: result,
            tool_call_id: call.id ?? `${call.name}-${round}`,
            name: call.name,
          }),
        );
        steps.push({
          round,
          type: 'tool',
          content: result,
          toolName: call.name,
          args: call.args,
          result,
        });
      }

      return handleTurn(round + 1);
    };

    const answer = await handleTurn(1);
    const toolResult = [...this.history]
      .reverse()
      .find((message) => message.type === 'tool');

    return {
      question,
      toolResult: toolResult ? messageText(toolResult.content) : '',
      answer,
      history: this.history.map(serializeMessage),
      steps,
    };
  }
}

/** 模型消息的 content 可能是字符串，也可能是带 text 的内容块。统一收成一段文本。 */
function messageText(content: unknown) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') {
          return part;
        }
        if (part && typeof part === 'object' && 'text' in part) {
          return String(part.text ?? '');
        }
        return '';
      })
      .join('');
  }
  return content == null ? '' : JSON.stringify(content);
}

/** 把 LangChain 消息收成前端能直接展示的普通对象。 */
function serializeMessage(message: BaseMessage) {
  const role =
    message.type === 'system'
      ? 'system'
      : message.type === 'human'
        ? 'user'
        : message.type === 'tool'
          ? 'tool'
          : 'assistant';
  const toolCalls =
    'tool_calls' in message && Array.isArray(message.tool_calls)
      ? message.tool_calls.map((call) => ({
          id: call.id,
          name: call.name,
          args: call.args,
        }))
      : undefined;

  return {
    role,
    content: messageText(message.content),
    ...(toolCalls?.length ? { toolCalls } : {}),
    ...('tool_call_id' in message && message.tool_call_id
      ? { toolCallId: message.tool_call_id }
      : {}),
  };
}
