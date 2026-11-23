"""Pass the configured editor instructions through without bundled profiles."""


def is_deepseek_model(model):
    value = model.strip().lower()
    return value == "deepseek" or value.startswith("deepseek-")


def instructions_for_model(instructions, model):
    return instructions
