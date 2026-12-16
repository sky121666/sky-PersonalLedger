/// Keep retries user-initiated. Riverpod 3 otherwise repeats failed requests
/// in the background and delays the error and retry controls.
Duration? manualRetryOnly(int retryCount, Object error) => null;
