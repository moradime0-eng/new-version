declare module 'ghasedaksms' {
  interface GhasedakOtpCommand {
    receptors: Array<{ mobile: string; clientReferenceId?: string }>;
    templateName: string;
    inputs: Array<{ param: string; value: string }>;
    sendDate?: string;
    udh?: boolean;
  }

  class Ghasedak {
    constructor(apiKey: string);
    sendOtpSms(command: GhasedakOtpCommand): Promise<unknown>;
  }

  export = Ghasedak;
}
