import Ajv from "ajv";
import Ajv2019 from "ajv/dist/2019";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
self.onmessage = ({ data }) => {
  try {
    const draft =
      typeof data.schema === "object" && data.schema
        ? data.schema.$schema
        : undefined;
    const options = {
      allErrors: true,
      strict: false,
      validateFormats: true,
      ownProperties: true,
      logger: false as const,
    };
    let validator;
    if (
      !draft ||
      /^https?:\/\/json-schema.org\/draft\/2020-12\/schema#?$/.test(draft)
    )
      validator = new Ajv2020(options);
    else if (
      /^https?:\/\/json-schema.org\/draft\/2019-09\/schema#?$/.test(draft)
    )
      validator = new Ajv2019(options);
    else if (/^https?:\/\/json-schema.org\/draft-07\/schema#?$/.test(draft))
      validator = new Ajv(options);
    else
      throw new Error(
        "이 스키마 버전은 지원하지 않습니다. draft-07, 2019-09, 2020-12를 사용하세요.",
      );
    addFormats(validator);
    const validate = validator.compile(data.schema);
    const valid = validate(data.value);
    self.postMessage({
      valid,
      errors: (validate.errors ?? []).slice(0, 100).map((error) => ({
        path: error.instancePath || "/",
        message: error.message ?? "스키마 조건을 확인하세요.",
      })),
    });
  } catch (error) {
    self.postMessage({
      error: `스키마를 확인하세요. ${error instanceof Error ? error.message : "검증 오류"} 외부 참조는 가져오지 않습니다.`,
    });
  }
};
