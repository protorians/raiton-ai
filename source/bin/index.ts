#!/usr/bin/env node
import "reflect-metadata"
import {Command} from "commander"
import {RaitonCommands, RaitonConfig} from "raiton/core"
import AiCommand from "../commands/definitions.ts"

const cli = new Command().name("raiton-ai").version("0.2.0")

try {
  await RaitonConfig.sync(process.cwd())
} catch {
  // The standalone binary remains usable outside a Raiton project; commands
  // report a clear prerequisite error instead of crashing.
}

const appdir = new URL("../..", import.meta.url).pathname
const harvester = new RaitonCommands(cli, appdir, process.cwd())
await harvester.harvest()
const aiCommand = cli.commands.find(command => command.name() === "ai")
if (!aiCommand || !aiCommand.commands.some(command => command.name() === "init")) {
  const command = new AiCommand(cli, process.cwd(), appdir)
  command.register()
}
cli.parse(process.argv)
