export interface PublisherConfig {
  baseUrl: URL;
  repositoryId: string;
  svnWorkingCopy: string;
  credentialService: string;
  credentialAccount: string;
}

type Environment = Readonly<Record<string, string | undefined>>;

const required = (environment: Environment, name: string): string => {
  const value = environment[name]?.trim();
  if (!value) {
    throw new Error(`Missing required configuration: ${name}`);
  }
  return value;
};

const parseBaseUrl = (value: string): URL => {
  const url = new URL(value);
  const isLoopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    throw new Error("PROGRAM_HUB_BASE_URL must use HTTPS unless it targets localhost");
  }
  return url;
};

export const loadPublisherConfig = (environment: Environment): PublisherConfig => ({
  baseUrl: parseBaseUrl(required(environment, "PROGRAM_HUB_BASE_URL")),
  repositoryId: required(environment, "PROGRAM_HUB_REPOSITORY_ID"),
  svnWorkingCopy: required(environment, "PROGRAM_HUB_SVN_WORKING_COPY"),
  credentialService: required(environment, "PROGRAM_HUB_CREDENTIAL_SERVICE"),
  credentialAccount: required(environment, "PROGRAM_HUB_CREDENTIAL_ACCOUNT"),
});
