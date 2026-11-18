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
    
    async translate(text:string,targetLanguage:string){
        const prompts = ChatPromptTemplate.fromMessages([
            ["system","你是一个翻译注释，只输出翻译结果"],
            ["user",`请将以下内容翻译成{targetLanguage}：{text}`],
        ])

        const chain = prompts.pipe(this.chatOllama).pipe(new StringOutputParser());
        const result = await chain.invoke({text,targetLanguage});
        return {
            text,
            targetLanguage,
            result,
        }
    }
}
