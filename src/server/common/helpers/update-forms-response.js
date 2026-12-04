/**
 * @summary Updates matching file fields in the formData with additional cdp-uploader data
 * @description
 * - Add data to formData fields data matched by fileId
 * - Pass items without fileId through, as is
 * @param {object} formData
 * @param {object[]} files
 * @returns {*}
 */
export function updateFormsResponse(formData, files) {
  // ordered with keys that appear in ready at bottom (so status ordering remains same)
  const updateFields = (file) => ({
    fileStatus: file.fileStatus,
    contentLength: file.contentLength,
    checksumSha256: file.checksumSha256,
    detectedContentType: file.detectedContentType,
    s3Key: file.s3Key,
    s3Bucket: file.s3Bucket,
    hasError: file.hasError,
    ...(file?.errorMessage && {
      errorMessage: file.errorMessage
    }),
    ...(file?.errorCode && {
      errorCode: file.errorCode
    }),
    ...(file?.errorParams && {
      errorParams: file.errorParams
    })
  })

  return Object.entries(formData).reduce(
    (updatedFields, [fieldKey, fieldValue]) => {
      const updateField = (value) => {
        if (!value?.fileId) {
          return value
        }

        const matchedFileUpdate = files.find(
          (fileUpdate) => fileUpdate?.fileId === value.fileId
        )

        return matchedFileUpdate
          ? {
              ...value,
              ...updateFields(matchedFileUpdate)
            }
          : value
      }

      updatedFields[fieldKey] = Array.isArray(fieldValue)
        ? fieldValue.map(updateField)
        : updateField(fieldValue)

      return updatedFields
    },
    {}
  )
}
