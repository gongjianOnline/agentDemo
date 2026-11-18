import { Injectable } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import { config } from '../config';
import { ChatPromptTemplate } from '@langchain/core/prompts';
import { StringOutputParser } from '@langchain/core/output_parsers';

@Injectable()
export class PromptsService {
    private chatOllama = new ChatOllama({
        model:config.ollama.chatModel,
        baseUrl:config.ollama.host,
        temperature:config.ollama.temperature,
        think:false, // 不进行思考，直接返回回答
        numPredict:512, //生成文本的最大 token 数量
    });
    
    /**
     * 把一段文本翻译成指定语言。
     * 流程：用模板拼出对话 → 交给本地 Ollama 模型 → 从模型回复里取出纯文本。
     * @param text 待翻译的原文
     * @param targetLanguage 目标语言，例如「英文」「日语」
     */
    async translate(text:string,targetLanguage:string){
        // ChatPromptTemplate 是「带占位符的对话模板」，现在还不会调用模型。
        // fromMessages 按顺序定义多条消息，每条是 [角色, 内容]。
        const prompts = ChatPromptTemplate.fromMessages([
            // system：给模型的人设和规则，用户看不到，但模型会遵守。
            ["system","你是一个翻译注释，只输出翻译结果"],
            // user：模拟用户说的话。花括号是 LangChain 的占位符，不是 JavaScript 变量。
            // 用的是反引号字符串，但没有写 ${}，所以 {targetLanguage}、{text} 会原样留给模板。
            // invoke 时才会把这两个名字替换成真正的参数。
            ["user",`请将以下内容翻译成{targetLanguage}：{text}`],
        ])

        // pipe 把上一步的输出接给下一步，组成一条链（LCEL）：
        // 1. prompts：把变量填进模板，得到完整的 system + user 消息
        // 2. this.chatOllama：把这些消息发给上面 new ChatOllama 配置的模型，得到 AI 消息对象
        // 3. StringOutputParser：模型返回的是带 content、token 用量等信息的对象，解析器只留下文本字符串
        const chain = prompts.pipe(this.chatOllama).pipe(new StringOutputParser());
        // invoke 真正执行这条链。对象的键必须和模板里的 {占位符} 同名。
        // 这里的 text、targetLanguage 是参数的简写，等价于 { text: text, targetLanguage: targetLanguage }。
        const result = await chain.invoke({text,targetLanguage});
        // 把原文、目标语言和译文一起返回，方便接口调用方对照。
        return {
            text,
            targetLanguage,
            result,
        }
    }
}
