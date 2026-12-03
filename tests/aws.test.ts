import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {signAwsV4} from "../source/utils/aws.ts"
import {HttpProvider} from "../source/providers/http.ts"

describe("AWS SigV4", () => {
  it("matches the published AWS example signature", () => {
    const signed = signAwsV4({
      method: "GET",
      url: new URL("https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08"),
      headers: {"content-type": "application/x-www-form-urlencoded; charset=utf-8"},
      region: "us-east-1",
      service: "iam",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      date: new Date("2015-08-30T12:36:00Z"),
      includeContentSha256: false,
    })
    expect(signed.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, "
      + "SignedHeaders=content-type;host;x-amz-date, "
      + "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
    )
  })

  it("signs Bedrock requests without importing an AWS SDK", async () => {
    let captured: Record<string, string> = {}
    const provider = new HttpProvider({
      kind: "bedrock",
      baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
      region: "us-east-1",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      fetchImpl: (async (_url: any, init: any) => {
        captured = init.headers as Record<string, string>
        return new Response(JSON.stringify({
          id: "msg-1",
          content: [{type: "text", text: "bonjour"}],
          stop_reason: "end_turn",
          usage: {input_tokens: 2, output_tokens: 1},
        }), {status: 200, headers: {"content-type": "application/json"}})
      }) as any,
    })
    const response = await provider.chat({model: "anthropic.claude", messages: [{role: "user", content: "salut"}]})
    expect(response.content).toBe("bonjour")
    expect(captured.authorization.startsWith("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/")).toBe(true)
    expect(captured["x-amz-date"]).toBeDefined()
    expect(captured["x-amz-content-sha256"]).toBeDefined()
    expect(captured.authorization).toContain("SignedHeaders=")
  })

  it("fails closed when Bedrock credentials are missing", async () => {
    const previousAccess = process.env.AWS_ACCESS_KEY_ID
    const previousSecret = process.env.AWS_SECRET_ACCESS_KEY
    delete process.env.AWS_ACCESS_KEY_ID
    delete process.env.AWS_SECRET_ACCESS_KEY
    try {
      const provider = new HttpProvider({
        kind: "bedrock",
        baseUrl: "https://bedrock-runtime.us-east-1.amazonaws.com",
        region: "us-east-1",
        fetchImpl: (async () => new Response("{}", {status: 200})) as any,
      })
      await expect(provider.chat({model: "anthropic.claude", messages: [{role: "user", content: "x"}]}))
        .rejects.toMatchObject({code: "AI-1003_SECRET_MISSING"})
    } finally {
      if (previousAccess !== undefined) process.env.AWS_ACCESS_KEY_ID = previousAccess
      if (previousSecret !== undefined) process.env.AWS_SECRET_ACCESS_KEY = previousSecret
    }
  })
})
