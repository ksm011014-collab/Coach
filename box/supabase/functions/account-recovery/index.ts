import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@7";
import { recoveryHandler } from "./handler.mjs";

const env = (name: string) => Deno.env.get(name);
const sendMail = async (message: {to: string; subject: string; text: string}) => {
  const port = Number(env("RECOVERY_SMTP_PORT"));
  const transport = nodemailer.createTransport({
    host: env("RECOVERY_SMTP_HOST"), port, secure: port === 465, requireTLS: true,
    auth: {user: env("RECOVERY_SMTP_USER"), pass: env("RECOVERY_SMTP_PASSWORD")},
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  });
  try { await transport.sendMail({...message,from:env("RECOVERY_MAIL_FROM")}); }
  finally { transport.close(); }
};
export default {fetch:recoveryHandler({createClient,env,sendMail})};
